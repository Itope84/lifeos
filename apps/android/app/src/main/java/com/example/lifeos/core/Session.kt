package com.example.lifeos.core

import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable
import com.example.lifeos.device.Alarms
import com.example.lifeos.device.LiveLinkService
import com.example.lifeos.device.Prefs

/** Who is signed in, to which server (Session.swift on iPhone). */
class Session(private val ctx: Context) {
  companion object {
    const val DEFAULT_SERVER = "http://localhost:8860"
  }

  private val prefs = Prefs(ctx)
  val app: Context get() = ctx.applicationContext
  var token by mutableStateOf(prefs.token())
    private set
  var server by mutableStateOf(prefs.serverUrl().ifBlank { DEFAULT_SERVER })
    private set
  var outside by mutableStateOf(Net.outside())
    private set
  var enrolling by mutableStateOf(false)
  var enrolError by mutableStateOf<String?>(null)

  val signedIn get() = token.isNotBlank()

  /** "Pixel 9 app", the label the server shows under People. */
  private fun deviceName(): String =
    (Settings.Global.getString(ctx.contentResolver, "device_name") ?: "${Build.MANUFACTURER} ${Build.MODEL}").trim()

  @Serializable private data class Redeem(val code: String, val label: String)
  @Serializable private data class Redeemed(val token: String)
  @Serializable private data class EnrolBody(val code: String, val csr: String, val label: String)
  @Serializable private data class Enrolled(val token: String, val certificate: String)
  @Serializable private data class CsrBody(val csr: String)
  @Serializable private data class Certified(val certificate: String, val server: String)

  /** Trade a one-use code (from People, or `pnpm cli invite`) for this device's token. */
  suspend fun signIn(code: String, address: String) {
    val url = address.trim().trimEnd('/')
    if (!url.startsWith("http")) throw NetError(0, "That server address doesn't look right.")
    prefs.set(url, "")
    val res: Redeemed = Net.json.decodeFromString(
      Net.send("POST", "/api/auth/redeem", Net.body(Redeem(code.trim(), "${deviceName()} app")), token = null),
    )
    finish(url, res.token)
  }

  /**
   * A QR link from another device (lifeos://enrol?server=…&home=…&code=…): make a key here, get it certified and
   * this phone signed in, in one go. Works from anywhere: the enrol route is the one Cloudflare lets through.
   */
  suspend fun enrol(link: Uri) {
    val code = link.getQueryParameter("code")
    val out = link.getQueryParameter("server")
    if (code.isNullOrBlank() || out.isNullOrBlank()) throw NetError(0, "That QR code isn't a LifeOS one.")
    val home = link.getQueryParameter("home") ?: DEFAULT_SERVER
    ClientCert.newKey()
    val body = Net.json.encodeToString(EnrolBody(code, ClientCert.csr(deviceName()), "${deviceName()} app"))
    val res: Enrolled = try {
      prefs.set(out, "")
      Net.json.decodeFromString(Net.send("POST", "/api/enrol", Net.rawBody(body), token = null))
    } catch (e: NetError) {
      if (e.status != 0) throw e
      // No internet but on the home Wi-Fi: ask the Mac directly. If that fails too, say why the outside address
      // failed (the home one failing is expected away from home).
      prefs.set(home, "")
      try {
        Net.json.decodeFromString(Net.send("POST", "/api/enrol", Net.rawBody(body), token = null))
      } catch (h: NetError) {
        if (h.status != 0) throw h
        val why = e.cause?.let { c -> "${c.javaClass.simpleName}: ${c.message ?: "no detail"}" } ?: e.message
        throw NetError(0, "Couldn't reach $out to set up this phone ($why).")
      }
    }
    ClientCert.store(ctx, res.certificate)
    prefs.setOutside(out)
    finish(home, res.token)
    outside = Net.outside()
    Net.probe()
  }

  suspend fun enrolFrom(link: Uri) {
    enrolling = true
    enrolError = null
    try { enrol(link) } catch (e: Exception) { enrolError = e.message }
    enrolling = false
  }

  /** For a phone signed in before certificates: ask (from home or Tailscale) for one. */
  suspend fun useOutside() {
    ClientCert.newKey()
    val res: Certified = Net.call("POST", "/api/devices/certificate", CsrBody(ClientCert.csr(deviceName())))
    ClientCert.store(ctx, res.certificate)
    prefs.setOutside(res.server)
    outside = Net.outside()
  }

  private fun finish(url: String, t: String) {
    prefs.set(url, t)
    server = url
    token = t
    LiveLinkService.start(ctx)
    Thread { Alarms.refresh(ctx) }.start()
  }

  fun signOut() {
    Reader.close()
    prefs.set(server, "")
    token = ""
    ClientCert.remove(ctx)
    prefs.setOutside(null)
    outside = null
    LiveLinkService.stop(ctx)
    ViewCache.clear(app)
    ViewShortcuts.set(app, emptyList())
  }
}
