package com.example.lifeos.ui

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.view.ViewGroup
import android.webkit.ClientCertRequest
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.GraphicEq
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.QuestionMark
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Slideshow
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import com.example.lifeos.core.Artifact
import com.example.lifeos.core.ClientCertKeys
import com.example.lifeos.core.Net
import com.example.lifeos.core.NetError
import java.io.File

// Files the agent makes (and the ones you attach): cards in chats and opening them (Files.swift on iPhone). Android
// has no one built-in viewer: documents open in an installed app, with Share and Save to Downloads beside them.
// HTML artifacts open full screen inside LifeOS.

/** "PPTX · 36 KB". */
fun fileLine(a: Artifact): String {
  val ext = a.name.substringAfterLast('.', "").uppercase()
  val size = when {
    a.size >= 1_048_576 -> "%.1f MB".format(a.size / 1_048_576.0)
    a.size >= 1024 -> "${Math.round(a.size / 1024.0)} KB"
    else -> "${a.size} bytes"
  }
  return if (ext.isEmpty()) size else "$ext · $size"
}

fun fileIcon(kind: String): ImageVector = when (kind) {
  "document" -> Icons.Outlined.Description
  "slides" -> Icons.Outlined.Slideshow
  "sheet" -> Icons.Outlined.TableChart
  "page" -> Icons.Outlined.Language
  "image" -> Icons.Outlined.Image
  "audio" -> Icons.Outlined.GraphicEq
  "video" -> Icons.Outlined.Movie
  else -> Icons.Outlined.InsertDriveFile
}

/** A link in a reply or page that means a file in a chat (chat id, path): relative, or a full path through a chat folder. */
fun chatFileLink(url: String, chatId: String?): Pair<String, String>? {
  if (Regex("^(?!file:)[a-zA-Z][a-zA-Z0-9+.-]*:").containsMatchIn(url) || url.startsWith("#")) return null
  val s = Uri.decode(url.removePrefix("file://").substringBefore('#').substringBefore('?'))
  Regex("^/.*/chats/([\\w-]+)/(.+)$").find(s)?.let { return it.groupValues[1] to it.groupValues[2] }
  return if (chatId != null && s.isNotEmpty() && !s.startsWith("/")) chatId to s else null
}

suspend fun fileInfo(chat: String, path: String): Artifact = Net.get("/api/chats/$chat/fileinfo", mapOf("path" to path))

@Serializable private data class PathBody(val path: String)
@Serializable private data class FileLink(val url: String)

private enum class Then { Open, Share, Save }

/** Opening files: one for the app, so cards, links and the gallery behave the same. */
object Files {
  /** The HTML artifact showing full screen. */
  var page by mutableStateOf<Artifact?>(null)
  var fetching by mutableStateOf<String?>(null)
    private set
  private val scope = MainScope()

  fun open(ctx: Context, a: Artifact) {
    if (a.kind == "page") page = a else fetch(ctx, a, Then.Open)
  }

  fun open(ctx: Context, chat: String, path: String) {
    val app = ctx.applicationContext
    scope.launch {
      try {
        open(app, fileInfo(chat, path))
      } catch (e: Exception) {
        say(app, if ((e as? NetError)?.status == 404) "That file isn't there any more." else e.message)
      }
    }
  }

  fun share(ctx: Context, a: Artifact) = fetch(ctx, a, Then.Share)
  fun save(ctx: Context, a: Artifact) = fetch(ctx, a, Then.Save)

  private fun say(ctx: Context, text: String?) = Toast.makeText(ctx, text ?: "That didn't work.", Toast.LENGTH_LONG).show()

  /** The file on this phone under its own name; fetched again only when it has changed. */
  private suspend fun local(ctx: Context, a: Artifact): File = withContext(Dispatchers.IO) {
    val dir = File(ctx.cacheDir, "files/${Integer.toHexString("${a.chatId}/${a.path}/${a.updatedAt}/${a.size}".hashCode())}")
    val file = File(dir, a.name)
    if (!file.exists()) {
      dir.mkdirs()
      val part = File(dir, "${a.name}.part")
      Net.download("/api/chats/${a.chatId}/file/${a.path.split('/').joinToString("/") { Uri.encode(it) }}", part)
      if (!part.renameTo(file)) throw NetError(0, "Couldn't keep the file on this phone.")
    }
    file
  }

  private fun fetch(ctx: Context, a: Artifact, then: Then) {
    if (fetching != null) return
    fetching = a.name
    val app = ctx.applicationContext
    scope.launch {
      try {
        val file = local(app, a)
        when (then) {
          Then.Open -> view(app, a, file)
          Then.Share -> send(app, a, file)
          Then.Save -> {
            keep(app, a, file)
            say(app, "Saved to Downloads.")
          }
        }
      } catch (e: Exception) {
        say(app, e.message)
      } finally {
        fetching = null
      }
    }
  }

  private fun uri(ctx: Context, file: File) = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)

  private fun view(ctx: Context, a: Artifact, file: File) {
    val i = Intent(Intent.ACTION_VIEW)
      .setDataAndType(uri(ctx, file), a.mime)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      ctx.startActivity(i)
    } catch (_: ActivityNotFoundException) {
      say(ctx, "No app on this phone opens this. Share it or save it to Downloads instead.")
    }
  }

  private fun send(ctx: Context, a: Artifact, file: File) {
    val u = uri(ctx, file)
    val i = Intent(Intent.ACTION_SEND).setType(a.mime).putExtra(Intent.EXTRA_STREAM, u)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    i.clipData = ClipData.newRawUri(a.name, u)
    ctx.startActivity(Intent.createChooser(i, a.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }

  private suspend fun keep(ctx: Context, a: Artifact, file: File) = withContext(Dispatchers.IO) {
    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, a.name)
      put(MediaStore.Downloads.MIME_TYPE, a.mime)
      put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val r = ctx.contentResolver
    val u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw NetError(0, "Couldn't save to Downloads.")
    try {
      r.openOutputStream(u)!!.use { out -> file.inputStream().use { it.copyTo(out) } }
      r.update(u, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
    } catch (e: Exception) {
      r.delete(u, null, null)
      throw e
    }
  }

  /** A short-lived address for one file, safe to give a web view: it carries no sign-in token. */
  suspend fun link(a: Artifact): String =
    Net.base() + Net.call<PathBody, FileLink>("POST", "/api/chats/${a.chatId}/share", PathBody(a.path)).url
}

private fun field(source: String, key: String) =
  Regex("^\\s*$key:[ \\t]*(.+)$", RegexOption.MULTILINE).find(source)?.groupValues?.get(1)?.trim()?.trim('"', '\'')?.ifBlank { null }

/** The ```file block an agent places in a reply or page. [version] changes when the agent finishes a turn. */
@Composable
fun FileCard(source: String, inChat: String?) {
  val chatId = inChat ?: LocalRichHome.current
  val ctx = LocalContext.current
  val path = field(source, "path") ?: ""
  var file by remember(chatId, path) { mutableStateOf<Artifact?>(null) }
  var missing by remember(chatId, path) { mutableStateOf(chatId == null || path.isEmpty()) }
  LaunchedEffect(chatId, path, fileVersion) {
    if (chatId == null || path.isEmpty()) return@LaunchedEffect
    try {
      file = fileInfo(chatId, path)
      missing = false
    } catch (e: Exception) {
      if ((e as? NetError)?.status == 404) { file = null; missing = true }
    }
  }
  val f = file
  val name = field(source, "title") ?: f?.name ?: path.substringAfterLast('/').ifEmpty { "File" }
  CardBox(mute = missing, modifier = Modifier.tap(f != null) { Files.open(ctx, f!!) }) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      Box(Modifier.size(40.dp).background(P.tint, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
        Icon(if (missing) Icons.Outlined.QuestionMark else fileIcon(f?.kind ?: "other"), null, tint = if (missing) P.ink4 else P.accent, modifier = Modifier.size(20.dp))
      }
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        T(name, 16, FontWeight.Medium, lines = 2)
        T(if (missing) "This file is missing." else f?.let { fileLine(it) } ?: "…", 13, color = P.ink4)
      }
      if (f != null && Files.fetching == f.name) CircularProgressIndicator(Modifier.size(16.dp), color = P.ink3, strokeWidth = 2.dp)
    }
    if (f != null) Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Pill("Open", PillKind.Soft, small = true) { Files.open(ctx, f) }
      Pill("Share", PillKind.Outline, small = true) { Files.share(ctx, f) }
      Pill("Save to Downloads", PillKind.Plain, small = true) { Files.save(ctx, f) }
    }
  }
}

/** Bumped by the app when chats change or a turn ends, so cards look their file up again. */
var fileVersion by mutableStateOf(0)

/** The full-screen HTML artifact, over whatever is showing. */
@Composable
fun FilePageHost() {
  val a = Files.page ?: return
  val ctx = LocalContext.current
  var url by remember(a) { mutableStateOf<String?>(null) }
  var error by remember(a) { mutableStateOf<String?>(null) }
  LaunchedEffect(a) { try { url = Files.link(a) } catch (e: Exception) { error = e.message } }
  Dialog(onDismissRequest = { Files.page = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
    Column(Modifier.fillMaxSize().background(P.canvas)) {
      TopBar(a.name) {
        BarIcon(Icons.Outlined.Share, "Share") { Files.share(ctx, a) }
        BarIcon(Icons.Outlined.Close, "Close") { Files.page = null }
      }
      val u = url
      if (u != null) SealedWebView(u, Modifier.weight(1f).fillMaxWidth())
      else Box(Modifier.fillMaxSize().padding(22.dp), contentAlignment = Alignment.Center) {
        error?.let { Dim(it, P.red) } ?: CircularProgressIndicator(color = P.ink3)
      }
    }
  }
}

/** A web view that keeps nothing and goes nowhere: only the link it was given (and its frame). */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun SealedWebView(url: String, modifier: Modifier) {
  val ctx = LocalContext.current
  AndroidView(
    factory = { c ->
      WebView(c).apply {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        webViewClient = object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
            val home = Uri.parse(url)
            return !(req.url.host == home.host && req.url.port == home.port && req.url.path?.startsWith("/a/") == true)
          }
          override fun onReceivedClientCertRequest(view: WebView, request: ClientCertRequest) {
            val k = ClientCertKeys.get(ctx)
            if (k != null) request.proceed(k.first, k.second) else request.ignore()
          }
        }
        loadUrl(url)
      }
    },
    onRelease = { it.destroy() },
    modifier = modifier,
  )
}
