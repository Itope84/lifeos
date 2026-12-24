package com.example.lifeos.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.webkit.ClientCertRequest
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import kotlinx.coroutines.delay
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.lifeos.core.ClientCertKeys
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.screens.LocalRouter
import com.example.lifeos.screens.LocalStore
import org.json.JSONObject

/**
 * Native markdown for chat replies and pages: headings, paragraphs, lists, quotes, code, tables, rules. Rich fences
 * (cards, blocks, diagrams, lesson widgets) are drawn by the web app's /embed page in a web view, so they look and
 * act the same everywhere. Mirrors Markdown.swift and apps/app/src/components/Markdown.tsx.
 */
object MD {
  sealed interface Block {
    data class Heading(val level: Int, val text: String) : Block
    data class Para(val text: String) : Block
    data class Items(val ordered: Boolean, val items: List<String>) : Block
    data class Quote(val text: String) : Block
    data class Code(val lang: String, val text: String) : Block
    data class Rich(val lang: String, val fence: String) : Block
    data class Pending(val lang: String) : Block
    /** A file the agent hands over, drawn as a card. */
    data class File(val body: String) : Block
    data class NewChat(val body: String) : Block
    data class Table(val header: List<String>, val rows: List<List<String>>) : Block
    data object Rule : Block
  }

  val richLangs = setOf("card", "block", "blocks", "steps", "cases", "sim", "mermaid", "check", "math", "latex", "tex", "callout", "details", "input")

  fun parse(text: String): List<Block> {
    // HTML comments are page markers (<!-- block … -->), never shown.
    val lines = text.replace("\r\n", "\n").replace(Regex("<!--[\\s\\S]*?-->[ \\t]*"), "").split("\n")
    val out = mutableListOf<Block>()
    val para = mutableListOf<String>()
    fun flush() { if (para.isNotEmpty()) out.add(Block.Para(joinPara(para))); para.clear() }
    var i = 0
    while (i < lines.size) {
      val line = lines[i]
      val t = line.trim()
        if (t.startsWith("```") || t.startsWith("~~~")) {
          flush()
          // The fence is the whole run of marks (````steps```` needs four to open and close,
          // so an inner ``` fence inside still works); the closer needs at least as many.
          val mark = t[0]
          val fenceCount = t.takeWhile { it == mark }.length
          val lang = t.drop(fenceCount).trim().lowercase().split(" ").firstOrNull() ?: ""
          val body = mutableListOf<String>()
          i++
          var closed = false
          while (i < lines.size) {
            val cl = lines[i].trim()
            if (cl.length >= fenceCount && cl.all { it == mark }) { closed = true; i++; break }
          body.add(lines[i]); i++
        }
        val rich = lang in richLangs
        out.add(
          when {
            lang == "file" -> if (closed) Block.File(body.joinToString("\n")) else Block.Pending(lang)
            lang == "newchat" -> if (closed) Block.NewChat(body.joinToString("\n")) else Block.Pending(lang)
            rich && !closed -> Block.Pending(lang)
            rich -> Block.Rich(lang, "$t\n${body.joinToString("\n")}\n${mark.toString().repeat(fenceCount)}")
            else -> Block.Code(lang, body.joinToString("\n"))
          },
        )
        continue
      }
      if (t.isEmpty()) { flush(); i++; continue }
      val h = heading(t)
      if (h != null) { flush(); out.add(h); i++; continue }
      if (t == "---" || t == "***" || t == "___") { flush(); out.add(Block.Rule); i++; continue }
      // ![caption](src) on its own line: the web's picture (rounded, captioned, opens full size), via /embed.
      if (IMAGE.matches(t)) { flush(); out.add(Block.Rich("image", t)); i++; continue }
      if (t.startsWith(">")) {
        flush()
        val q = mutableListOf<String>()
        while (i < lines.size && lines[i].trim().startsWith(">")) { q.add(lines[i].trim().drop(1).trim()); i++ }
        out.add(Block.Quote(q.joinToString("\n")))
        continue
      }
      if (t.startsWith("|") && i + 1 < lines.size && isDivider(lines[i + 1])) {
        flush()
        val header = cells(t)
        i += 2
        val rows = mutableListOf<List<String>>()
        while (i < lines.size && lines[i].trim().startsWith("|")) { rows.add(cells(lines[i])); i++ }
        out.add(Block.Table(header, rows))
        continue
      }
      val li = listItem(t)
      if (li != null) {
        flush()
        val items = mutableListOf<String>()
        while (i < lines.size) {
          val l = lines[i]
          val lt = l.trim()
          val m = listItem(lt)
          if (m != null && m.first == li.first && !l.startsWith("    ")) items.add(m.second)
          else if (lt.isNotEmpty() && l.startsWith("  ") && items.isNotEmpty()) items[items.lastIndex] = items.last() + "\n" + lt
          else break
          i++
        }
        out.add(Block.Items(li.first, items))
        continue
      }
      para.add(line)
      i++
    }
    flush()
    return out
  }

  private fun joinPara(lines: List<String>) = buildString {
    lines.forEachIndexed { n, l ->
      val hard = l.endsWith("  ") || l.endsWith("\\")
      append(l.trim().removeSuffix("\\"))
      if (n < lines.lastIndex) append(if (hard) "\n" else " ")
    }
  }

  private fun heading(t: String): Block? {
    val n = t.takeWhile { it == '#' }.length
    if (n !in 1..6 || t.getOrNull(n) != ' ') return null
    return Block.Heading(n, t.drop(n + 1))
  }

  private fun listItem(t: String): Pair<Boolean, String>? {
    for (m in listOf("- ", "* ", "+ ")) if (t.startsWith(m)) return false to t.drop(2)
    val d = t.takeWhile { it.isDigit() }
    if (d.isNotEmpty() && d.length < 4) {
      val rest = t.drop(d.length)
      if (rest.startsWith(". ") || rest.startsWith(") ")) return true to rest.drop(2)
    }
    return null
  }

  private fun isDivider(l: String): Boolean {
    val t = l.trim()
    return t.startsWith("|") && t.contains("-") && t.all { it in "|-: " }
  }

  private fun cells(l: String): List<String> = l.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

  private val IMAGE = Regex("""!\[[^\]]*\]\([^)\s]+\)""")
  private val INLINE = Regex("""\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)""")

  /** Inline markdown: bold, italic, code, links. */
  fun inline(s: String, code: Color, codeBg: Color, link: Color): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (m in INLINE.findAll(s)) {
      append(s.substring(at, m.range.first))
      val g = m.groupValues
      when {
        g[1].isNotEmpty() || g[2].isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(inline(g[1].ifEmpty { g[2] }, code, codeBg, link)) }
        g[3].isNotEmpty() -> withStyle(SpanStyle(fontFamily = Fonts.mono, fontSize = 14.sp, color = code, background = codeBg)) { append(g[3]) }
        g[4].isNotEmpty() -> withLink(LinkAnnotation.Url(g[5], TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline)))) { append(g[4]) }
        g[6].isNotEmpty() || g[7].isNotEmpty() -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(inline(g[6].ifEmpty { g[7] }, code, codeBg, link)) }
      }
      at = m.range.last + 1
    }
    append(s.substring(at))
  }
}

@Composable
fun Markdown(text: String, chatId: String? = null, modifier: Modifier = Modifier) {
  val blocks = remember(text) { MD.parse(text) }
  val ctx = LocalContext.current
  val router = LocalRouter.current
  // A link to a chat file opens as one; the app's own pages ("/browser?open=…") open in the app's
  // own page, as the web's router does; anything else goes where links normally go.
  // In a note, a relative link means a file beside it (a gallery): opened through LifeOS in the browser.
  val note = LocalPageEdit.current?.note
  val links = remember(chatId, ctx, note, router) {
    object : UriHandler {
      override fun openUri(uri: String) {
        val file = chatFileLink(uri, chatId)
        if (file != null) Files.open(ctx, file.first, file.second)
        // LifeOS's own places open here, over a view if that's where this is.
        else if (uri.startsWith("lifeos:")) router.open(Uri.parse(uri))
        else if (note != null && !Regex("^([a-zA-Z][a-zA-Z0-9+.-]*:|[#/])").containsMatchIn(uri)) {
          val path = uri.removePrefix("./").split("/").joinToString("/") { Uri.encode(it) }
          val scope = note.substringBefore('/')
          // A private notebook's files come with it, not from beside the notes.
          val place = if (scope == "private") "chats/note~private~${note.substringAfter('/').substringBefore('~')}" else "notebooks/$scope"
          val url = "${Net.base()}/api/$place/file/$path?token=${Uri.encode(Net.token())}"
          try { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
        }
        else if (uri.startsWith("/")) {
          val u = Uri.parse(uri)
          if (u.path?.startsWith("/browser") == true) router.push(Route.MacBrowser(u.getQueryParameter("open")))
          else {
            val title = u.pathSegments.lastOrNull()?.replaceFirstChar { it.uppercase() } ?: "Page"
            router.push(Route.Web(title, uri))
          }
        }
        else try { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri))) } catch (_: Exception) {}
      }
    }
  }
  CompositionLocalProvider(LocalUriHandler provides links) {
    // Highlighting offers Ask in chat (a page with a chat) and Read from here beside Copy (AskToolbar.kt).
    AskSelection {
      SelectionContainer(modifier) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
          val nths = remember(blocks) { pageNths(blocks) }
          blocks.forEachIndexed { n, b -> BlockView(b, chatId, nths[n]) }
        }
      }
    }
  }
}

/** Small Copy button in the corner of a code block; says Copied for a moment. */
@Composable
private fun CopyCode(text: String, modifier: Modifier) {
  val clip = LocalClipboardManager.current
  var done by remember { mutableStateOf(false) }
  LaunchedEffect(done) { if (done) { delay(1500); done = false } }
  Box(modifier.clickable { clip.setText(AnnotatedString(text)); done = true }.padding(horizontal = 10.dp, vertical = 8.dp)) {
    T(if (done) "Copied" else "Copy", 12, family = Fonts.mono, color = P.ink3)
  }
}

@Composable
private fun inl(s: String) = MD.inline(s, P.ink, P.tint, P.link)

@Composable
private fun BlockView(b: MD.Block, chatId: String?, nths: List<Int> = emptyList()) {
  when (b) {
    is MD.Block.Heading -> Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Words(inl(b.text), Modifier.weight(1f), style = style(if (b.level == 1) 22 else if (b.level == 2) 19 else 18, FontWeight.Bold, P.ink, line = 28.sp))
      SectionPencil(b.text, nths.firstOrNull() ?: 0)
    }
    is MD.Block.Para -> Words(inl(b.text), style = style(16, FontWeight.Normal, P.ink2, line = 24.sp))
    is MD.Block.Items -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
      b.items.forEachIndexed { n, item ->
        val box = checkItem(item)
        if (box != null) CheckRow(box, nths.getOrElse(n) { 0 }) { ItemText(box.show, chatId) }
        else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          T(if (b.ordered) "${n + 1}." else "•", 16, color = P.ink3, line = 24)
          ItemText(item, chatId)
        }
      }
    }
    is MD.Block.Quote -> Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      Box(Modifier.width(3.dp).fillMaxWidth().background(P.ruleStrong))
      // Nested markdown is read-only: page edits target top-level items.
      CompositionLocalProvider(LocalPageEdit provides null) { Markdown(b.text, chatId) }
    }
    is MD.Block.Code -> Box(Modifier.fillMaxWidth().background(P.surface, RoundedCornerShape(10.dp))) {
      Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        T(b.text, 13, family = Fonts.mono, color = P.ink2, line = 19, modifier = Modifier.padding(12.dp))
      }
      CopyCode(b.text, Modifier.align(Alignment.TopEnd))
    }
    is MD.Block.Rich -> RichBlock(b.fence, chatId)
    is MD.Block.File -> FileCard(b.body, chatId)
    is MD.Block.NewChat -> NewChatCard(b.body, chatId)
    is MD.Block.Pending -> Row(
      Modifier.fillMaxWidth().background(P.tint, RoundedCornerShape(10.dp)).padding(12.dp),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      CircularProgressIndicator(Modifier.size(16.dp), color = P.ink3, strokeWidth = 2.dp)
      T(if (b.lang == "mermaid") "Drawing…" else if (b.lang == "file") "Adding a file…" else "Making a card…", 14, color = P.ink3)
    }
    is MD.Block.Table -> Box(Modifier.border(1.dp, P.rule, RoundedCornerShape(8.dp)).horizontalScroll(rememberScrollState())) {
      Column {
        Row { b.header.forEach { Cell(it, true) } }
        b.rows.forEach { row ->
          Box(Modifier.fillMaxWidth().height(1.dp).background(P.rule))
          Row { b.header.indices.forEach { c -> Cell(row.getOrElse(c) { "" }, false) } }
        }
      }
    }
    MD.Block.Rule -> Box(Modifier.fillMaxWidth().height(1.dp).background(P.rule))
  }
}

/** A list item's text; one with nested lines is its own (read-only) markdown. */
@Composable
private fun ItemText(item: String, chatId: String?) {
  if (item.contains("\n")) CompositionLocalProvider(LocalPageEdit provides null) { Markdown(item, chatId) }
  else Words(inl(item), style = style(16, FontWeight.Normal, P.ink2, line = 24.sp))
}

@Composable
private fun Cell(s: String, head: Boolean) =
  Words(inl(s), Modifier.width(150.dp).widthIn(min = 90.dp).padding(vertical = 8.dp, horizontal = 10.dp), style = style(14, if (head) FontWeight.Medium else FontWeight.Normal, if (head) P.ink else P.ink2))

/** Asks in the page's chat: set by the screen that shows the markdown (cards' "ask about this"). */
var askInChat: ((String) -> Unit)? = null

/** Shows the page's chat after a card button sent something into it (set by the page screen). */
var showPageChat: (() -> Unit)? = null

/**
 * Whose folder a note's live blocks and files come from (`note~mine~garden`), asked for as a chat's are. Apart from the
 * chat id, since a note has nobody to send a message to.
 */
val LocalRichHome = compositionLocalOf<String?> { null }

/** A card, block or diagram, drawn by the web app's /embed page. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun RichBlock(fence: String, chatId: String?) {
  val ctx = LocalContext.current
  val dark = P.dark
  var height by remember { mutableIntStateOf(60) }
  val signals = P.signals
  // On a page you can work on, the block knows its page, so an input saves itself into it.
  val edit = LocalPageEdit.current
  val page = edit?.page?.takeIf { edit.note == null }
  val note = edit?.note
  val folder = chatId ?: LocalRichHome.current
  val router = LocalRouter.current
  val reload = rememberUpdatedState(edit?.reload)
  // Sent back with each message: the sealed frame of a block an agent wrote can reach the bridge too, but not this.
  val word = remember { java.util.UUID.randomUUID().toString() }
  val url = remember(fence, dark, signals, folder, page, note) {
    val md = Base64.encodeToString(fence.toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    val q = "theme=${if (dark) "dark" else "light"}&style=${if (signals) "signals" else "original"}&t=${Uri.encode(Net.token())}${folder?.let { "&chat=$it" } ?: ""}${page?.let { "&page=${Uri.encode(it)}" } ?: ""}${note?.let { "&note=${Uri.encode(it)}" } ?: ""}&k=$word&md=$md"
    "${Net.base()}/embed#$q"
  }
  var web by remember { mutableStateOf<WebView?>(null) }
  val store = LocalStore.current
  LaunchedEffect(web) {
    val view = web ?: return@LaunchedEffect
    // The event is JSON, so it goes in as it is.
    store.blockChanges.collect { view.evaluateJavascript("window.dispatchEvent(new CustomEvent('lifeos-block',{detail:$it}))", null) }
  }
  AndroidView(
    factory = { c ->
      WebView(c).apply {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        setBackgroundColor(android.graphics.Color.TRANSPARENT)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        isVerticalScrollBarEnabled = false
        addJavascriptInterface(object {
          @JavascriptInterface
          fun post(s: String) {
            val o = try { JSONObject(s) } catch (_: Exception) { return }
            // Height is harmless, and a page cached from before the word still needs it.
            if (o.has("height")) post { height = o.optInt("height").coerceIn(20, 20000) }
            if (o.optString("k") != word) return
            post {
              o.optString("ask").takeIf { it.isNotBlank() }?.let { askInChat?.invoke(it) }
              o.optString("open").takeIf { it.isNotBlank() }?.let { Uri.parse(it) }?.let {
                if (it.scheme == "lifeos") router.open(it) else ctx.startActivity(Intent(Intent.ACTION_VIEW, it))
              }
              if (o.has("saved")) reload.value?.invoke()
              if (o.has("said")) showPageChat?.invoke()
              o.optString("haptic").takeIf { it.isNotBlank() }?.let {
                performHapticFeedback(if (it == "tick") HapticFeedbackConstants.CLOCK_TICK else HapticFeedbackConstants.VIRTUAL_KEY)
              }
            }
          }
        }, "LifeOSNative")
        webViewClient = object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
            if (req.url.host == Uri.parse(Net.base()).host) return false
            ctx.startActivity(Intent(Intent.ACTION_VIEW, req.url))
            return true
          }
          override fun onReceivedClientCertRequest(view: WebView, request: ClientCertRequest) {
            val k = ClientCertKeys.get(ctx)
            if (k != null) request.proceed(k.first, k.second) else request.ignore()
          }
        }
        loadUrl(url)
        web = this
      }
    },
    update = { if (it.url != url) it.loadUrl(url) },
    modifier = Modifier.fillMaxWidth().height(height.dp),
  )
}
