package com.example.lifeos.core

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.example.lifeos.device.Prefs
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** A failed call, in words the app can show. */
class NetError(val status: Int, message: String, cause: Throwable? = null) : Exception(message, cause) {
  val signedOut get() = status == 401
}

/**
 * Talks to the LifeOS server: JSON calls with the bearer token, and server-sent event streams. Calls go to the home
 * address when it answers, else to the outside address with this phone's client certificate (Net.swift on iPhone).
 * One instance for the app and its background parts (the live link, alarms).
 */
object Net {
  val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }
  private val JSON = "application/json".toMediaType()

  private lateinit var app: Context
  @Volatile var usesOutside = false
    private set

  lateinit var http: OkHttpClient
    private set
  /** Long-lived streams: no read timeout. */
  lateinit var streams: OkHttpClient
    private set
  private lateinit var quick: OkHttpClient

  fun init(ctx: Context) {
    if (::app.isInitialized) return
    app = ctx.applicationContext
    val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(null as KeyStore?) }
    val trust = tmf.trustManagers.first { it is X509TrustManager } as X509TrustManager
    val ssl = SSLContext.getInstance("TLS").apply { init(arrayOf(ClientCert.KeyManager(app)), arrayOf(trust), null) }
    http = OkHttpClient.Builder()
      .sslSocketFactory(ssl.socketFactory, trust)
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .build()
    streams = http.newBuilder().readTimeout(0, TimeUnit.SECONDS).build()
    quick = http.newBuilder().connectTimeout(2500, TimeUnit.MILLISECONDS).callTimeout(2500, TimeUnit.MILLISECONDS).build()
  }

  private val prefs get() = Prefs(app)
  fun home(): String = prefs.serverUrl().trimEnd('/').ifBlank { Session.DEFAULT_SERVER }
  fun outside(): String? = prefs.outside().trimEnd('/').takeIf { it.isNotBlank() && ClientCert.installed(app) }
  /** Where calls go right now. */
  fun base(): String = outside()?.takeIf { usesOutside } ?: home()
  fun token(): String = prefs.token()

  /** Checks the home address with a short timeout and picks it or the outside one. */
  suspend fun probe() = withContext(Dispatchers.IO) {
    if (outside() == null) { usesOutside = false; return@withContext }
    val ok = try {
      quick.newCall(Request.Builder().url("${home()}/api/health").build()).execute().use { it.code == 200 }
    } catch (_: Exception) { false }
    usesOutside = !ok
  }

  /** [path] may already be percent-encoded (file names with spaces). */
  fun url(path: String, query: Map<String, String> = emptyMap()): String {
    val b = "${base()}$path".toHttpUrl().newBuilder()
    for ((k, v) in query) b.addQueryParameter(k, v)
    return b.build().toString()
  }

  private fun request(method: String, path: String, query: Map<String, String>, body: RequestBody?, token: String?) =
    Request.Builder().url(url(path, query)).apply {
      token?.takeIf { it.isNotBlank() }?.let { header("Authorization", "Bearer $it") }
      method(method, body ?: if (method == "GET" || method == "DELETE") null else ByteArray(0).toRequestBody(JSON))
    }.build()

  /** A call; the answer's body as text. Retries once on the other address when it can't connect. */
  suspend fun send(
    method: String,
    path: String,
    body: RequestBody? = null,
    query: Map<String, String> = emptyMap(),
    token: String? = token(),
    retried: Boolean = false,
  ): String {
    val res = try {
      http.newCall(request(method, path, query, body, token)).await()
    } catch (e: IOException) {
      val was = usesOutside
      probe()
      if (!retried && outside() != null && was != usesOutside) return send(method, path, body, query, token, true)
      throw NetError(0, if (outside() == null) "Can't reach LifeOS. Check Tailscale or the home Wi-Fi." else "Can't reach LifeOS. Check the phone's connection.", e)
    }
    return res.use { r ->
      val text = withContext(Dispatchers.IO) { r.body?.string() ?: "" }
      if (!r.isSuccessful) {
        throw NetError(r.code, said(text) ?: "LifeOS answered ${r.code}.")
      }
      text
    }
  }

  /** A GET straight into a file. */
  suspend fun download(path: String, into: java.io.File) {
    val res = try {
      http.newCall(request("GET", path, emptyMap(), null, token())).await()
    } catch (e: IOException) {
      probe()
      throw NetError(0, "Can't reach LifeOS. Try again.")
    }
    res.use { r ->
      if (!r.isSuccessful) throw NetError(r.code, if (r.code == 404) "That file isn't there any more." else "LifeOS answered ${r.code}.")
      withContext(Dispatchers.IO) { into.outputStream().use { out -> r.body!!.byteStream().copyTo(out) } }
    }
  }

  /** A GET kept in memory: a paragraph's sound, which may be from a private note, so it's never written down. */
  suspend fun bytes(path: String): ByteArray {
    val res = try {
      http.newCall(request("GET", path, emptyMap(), null, token())).await()
    } catch (e: IOException) {
      probe()
      throw NetError(0, "Can't reach LifeOS. Try again.", e)
    }
    return res.use { r ->
      val b = withContext(Dispatchers.IO) { r.body?.bytes() ?: ByteArray(0) }
      if (!r.isSuccessful) throw NetError(r.code, said(b.decodeToString()) ?: "LifeOS answered ${r.code}.")
      b
    }
  }

  /** The words in an error answer. */
  private fun said(text: String): String? =
    try { json.parseToJsonElement(text).let { (it as? JsonObject)?.get("error")?.jsonPrimitive?.content } } catch (_: Exception) { null }

  suspend inline fun <reified T> get(path: String, query: Map<String, String> = emptyMap()): T =
    json.decodeFromString(send("GET", path, query = query))

  suspend inline fun <reified B, reified T> call(method: String, path: String, body: B): T =
    json.decodeFromString(send(method, path, body(body)))

  /** A call whose answer we don't need. */
  suspend inline fun <reified B> fire(method: String, path: String, body: B) {
    send(method, path, body(body))
  }

  suspend fun fire(method: String, path: String) {
    send(method, path)
  }

  inline fun <reified B> body(b: B): RequestBody = json.encodeToString(b).toRequestBody("application/json".toMediaType())
  fun rawBody(text: String): RequestBody = text.toRequestBody(JSON)

  /** Server-sent events: each `data:` payload (pings left out); ends when the connection drops. */
  fun events(path: String): Flow<String> = callbackFlow {
    val call = streams.newCall(request("GET", path, emptyMap(), null, token()).newBuilder().header("Accept", "text/event-stream").build())
    val t = Thread {
      try {
        call.execute().use { r ->
          if (!r.isSuccessful) throw NetError(r.code, "Stream answered ${r.code}.")
          val src = r.body!!.source()
          var event = ""
          val data = StringBuilder()
          while (true) {
            val line = src.readUtf8Line() ?: break
            when {
              line.isEmpty() -> {
                if (event != "ping" && data.isNotEmpty()) trySend(data.toString())
                event = ""; data.setLength(0)
              }
              line.startsWith(":") -> {}
              line.startsWith("event:") -> event = line.substring(6).trim()
              line.startsWith("data:") -> { if (data.isNotEmpty()) data.append('\n'); data.append(line.substring(5).trimStart()) }
            }
          }
        }
        close()
      } catch (e: Exception) {
        close(e)
      }
    }.apply { isDaemon = true; start() }
    awaitClose { call.cancel(); t.interrupt() }
  }.flowOn(Dispatchers.IO)
}

suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
  enqueue(object : Callback {
    override fun onFailure(call: Call, e: IOException) { if (cont.isActive) cont.resumeWithException(e) }
    override fun onResponse(call: Call, response: Response) = cont.resume(response)
  })
  cont.invokeOnCancellation { cancel() }
}
