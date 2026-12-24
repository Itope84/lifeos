package com.example.lifeos.screens

import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import com.example.lifeos.core.AutoLabel
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.CallSplit
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.example.lifeos.core.AutoRoute
import com.example.lifeos.core.ChatItem
import com.example.lifeos.core.ChatSummary
import com.example.lifeos.core.Net
import com.example.lifeos.core.PageData
import com.example.lifeos.core.Route
import com.example.lifeos.core.Router
import com.example.lifeos.core.ViewChats
import com.example.lifeos.ui.Files
import com.example.lifeos.ui.BarIcon
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.LocalPageEdit
import com.example.lifeos.ui.PageEditor
import com.example.lifeos.ui.SectionEditor
import com.example.lifeos.ui.Fonts
import com.example.lifeos.ui.Markdown
import com.example.lifeos.ui.P
import com.example.lifeos.ui.ReadButton
import com.example.lifeos.ui.heard
import com.example.lifeos.core.ReadSource
import androidx.compose.foundation.layout.offset
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TitleText
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.LocalAsk
import com.example.lifeos.ui.LocalRead
import com.example.lifeos.ui.askInChat
import com.example.lifeos.ui.showPageChat
import com.example.lifeos.ui.tap
import com.example.lifeos.ui.ToggleRow
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind

/**
 * A chat. With a page (a Learn lesson, a chat's brief) the page is the screen and the conversation sits behind the
 * Chat button; without one, the conversation is the screen. A null id starts a new chat.
 */
@Composable
fun ChatScreen(chatId: String?) {
  val store = LocalStore.current
  val router = LocalRouter.current
  val panel = LocalPanel.current
  var page by remember { mutableStateOf<PageData?>(null) }
  var loaded by remember { mutableStateOf(chatId == null) }
  val busy = chatId?.let { store.busy[it] } == true
  var editing by remember { mutableStateOf(false) }
  var section by remember { mutableStateOf<Pair<String, Int>?>(null) }
  // Bumped after your own edit, to fetch the page again.
  var reloads by remember { mutableIntStateOf(0) }
  LaunchedEffect(chatId, busy, reloads) {
    if (chatId == null) return@LaunchedEffect
    try { page = Net.get("/api/chats/$chatId/page") } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) {}
    loaded = true
  }
  val p = page
  if (chatId != null && p != null && p.pages.isNotEmpty()) {
    PanelChat(chatId)
    // "Ask about this" on a card or a passage goes to the page's own chat.
    DisposableEffect(chatId) {
      askInChat = { text -> panel.open = true; kotlinx.coroutines.MainScope().launch { try { store.send(chatId, text, emptyList()) } catch (_: Exception) {} } }
      showPageChat = { panel.open = true }
      onDispose { askInChat = null; showPageChat = null }
    }
    val chat = store.chats.firstOrNull { it.id == chatId }
    // Highlight › Ask in chat: the passage goes into the page's chat box, for you to add the question.
    CompositionLocalProvider(LocalAsk provides { q -> panel.quote = q; panel.open = true }) {
    if (chat?.kind == "learn") { LessonScreen(chatId, chat, p); return@CompositionLocalProvider }
    Screen(bar = {
      TopBar("Page", onBack = { router.back() }) {
        // A course has a speaker in each chapter instead.
        if (p.course == null) p.text?.takeIf { it.isNotBlank() }?.let {
          ReadButton(pageSource(chatId, chat?.title, p.name, it), 22)
        }
        PageMenu(chatId, chat, course = p.course != null, editing = if (p.course == null) editing else null) { editing = it }
      }
    }) {
      chat?.view?.let { v -> item { FromView(v, Modifier.clip(RoundedCornerShape(12.dp))) } }
      if (busy) item {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
          Icon(Icons.Outlined.AutoAwesome, null, tint = P.accent, modifier = Modifier.size(18.dp))
          T("The agent is working; the page updates when it's done.", 14, color = P.ink3)
        }
      }
      if (editing && p.course == null) item {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
          Icon(Icons.Outlined.Edit, null, tint = P.accent, modifier = Modifier.size(18.dp))
          T("Edit mode: tap a pencil to change that section.", 14, color = P.ink3, modifier = Modifier.weight(1f))
          T("Done", 14, color = P.accent, modifier = Modifier.tap { editing = false }.padding(6.dp))
        }
      }
      chat?.let { item { TitleText(it.title) } }
      item {
        p.text?.let {
          CompositionLocalProvider(
            LocalPageEdit provides PageEditor(chatId, p.name ?: "page.md", editing, { reloads++ }, { h, n -> section = h to n }),
            LocalRead provides pageSource(chatId, chat?.title, p.name, it),
          ) {
            Markdown(stripTitle(it), chatId)
          }
        } ?: Dim("This page hasn't been written yet.")
      }
    }
    section?.let { (h, n) -> SectionEditor(chatId, p.name ?: "page.md", h, n, onClose = { section = null }, onSaved = { reloads++ }) }
    }
  } else if (loaded) {
    PanelChat(null)
    Conversation(chatId, null, null, null)
  } else {
    // Asking whether it has a page can take a while away from home: never a bare screen with no way back.
    PanelChat(null)
    Column(Modifier.fillMaxSize().background(P.canvas)) {
      TopBar(store.chats.firstOrNull { it.id == chatId }?.title ?: "", onBack = { router.back() })
      Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = P.ink3) }
    }
  }
}

private const val MAKE_PAGE =
  "Start a page for this chat (page.md): what we are doing, the decisions so far, the steps and what is left. Keep it current from now on."
private const val MAKE_NOTE =
  "Write up this chat in a note in this view's notebook: what we are doing, the decisions so far, the steps and what is left. Keep it current from now on."

/** A chat's page to read aloud. */
fun pageSource(chatId: String, title: String?, name: String?, text: String) =
  ReadSource("page:$chatId/${name ?: ""}", title ?: "Page", text, "lifeos://chat/$chatId")

/** The page's own first heading repeats the title shown above it. */
fun stripTitle(text: String) = if (text.startsWith("# ")) text.substringAfter("\n", "") else text

/** The transcript and the reply box, for a chat screen or the agent panel. */
@Composable
fun Conversation(
  chatId: String?, title: String?, empty: String?, onClose: (() -> Unit)?,
  /** A passage to ask about (from a page), put in the reply box. */
  quote: String? = null, onQuoteUsed: () -> Unit = {},
  /** Over a view (see ViewChatsSheet), on its narrower bar. */
  over: Boolean = false,
) {
  val store = LocalStore.current
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  val ctx = androidx.compose.ui.platform.LocalContext.current
  var id by remember { mutableStateOf<String?>(null) }
  var chat by remember { mutableStateOf<ChatSummary?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  val cid = id ?: chatId
  val items = cid?.let { store.items[it] }.orEmpty()
  val streaming = cid?.let { store.streaming[it] }.orEmpty()
  val approvals = store.approvals.filter { it.chatId == cid }
  val busy = cid?.let { store.busy[it] } == true
  val hear = remember(items, busy) { heard(items, busy) }

  suspend fun load() {
    val c = id ?: chatId ?: return
    try { chat = store.loadChat(c); error = null } catch (e: Exception) { error = e.message }
  }
  LaunchedEffect(cid, store.listVersion) { load() }
  var menu by remember { mutableStateOf(false) }
  var picking by remember { mutableStateOf(false) }
  var labelling by remember { mutableStateOf(false) }
  val c0 = chat
  val a0 = c0?.auto
  if (labelling && a0 != null && cid != null) AutoLabelSheet(a0, { labelling = false }) { tier, wait ->
    labelling = false
    scope.launch {
      try { Net.fire("POST", "/api/chats/$cid/auto-label", AutoLabel(tier, wait)) } catch (e: Exception) { error = e.message }
      load()
    }
  }
  if (picking && c0 != null && cid != null) ModelSheet(c0.engine, c0.model, { picking = false }, c0.auto, {
    picking = false
    scope.launch {
      try { Net.fire("PATCH", "/api/chats/$cid", mapOf("auto" to true)) } catch (_: Exception) {}
      load()
    }
  }) { engine, model ->
    picking = false
    scope.launch {
      try { Net.fire("PATCH", "/api/chats/$cid", mapOf("engine" to engine, "model" to model)) } catch (_: Exception) {}
      load()
    }
  }

  val list = rememberLazyListState()
  val groups = remember(items) { group(items) }
  val total = groups.size + streaming.size + approvals.size + 2
  LaunchedEffect(groups.size, streaming.values.sumOf { it.length }, approvals.size) {
    if (total > 0) list.scrollToItem(total - 1)
  }

  Column(Modifier.fillMaxSize().background(if (title == null && !over) P.canvas else P.side)) {
    if (title != null) {
      TopBar(title, chat?.modelLabel) {
        if (onClose != null) BarIcon(Icons.Outlined.Close, "Close", onClose)
      }
    } else {
      // Over a view the chat's name takes the room; its model is in the menu.
      val name = chat?.let { if (over && it.kind == "view") "Changes to this view" else it.title } ?: if (cid == null) "New chat" else ""
      TopBar(name, chat?.takeIf { !over }?.let { cost(it) }, { router.back() }, if (over) "All chats" else "Back") {
        val c = chat
        if (c != null && cid != null) Box {
          BarIcon(Icons.Outlined.MoreHoriz, "Chat options") { menu = true }
          DropdownMenu(menu, { menu = false }, containerColor = P.surface) {
            DropdownMenuItem({ T("Model: ${c.modelLabel}", 15) }, { menu = false; picking = true })
            if (c.auto != null) DropdownMenuItem({ T("Auto model: wrong choice", 15) }, { menu = false; labelling = true })
            DropdownMenuItem({ T("Files", 15) }, { menu = false; router.push(Route.Files(cid)) })
            val v = c.view
            // A view's chats keep things in its notebook: a page couldn't be seen from the view.
            if (v != null) {
              DropdownMenuItem({ T("Notebook", 15) }, {
                menu = false
                scope.launch {
                  try { Router.note(Net.get<ViewChats>("/api/views/${v.id}/chats").note.id)?.let(router::push) } catch (e: Exception) { error = e.message }
                }
              })
              DropdownMenuItem({
                Column {
                  T("Make a note", 15)
                  T("In the notebook this view's chats share: the plan, decisions, steps, what's left.", 12, color = P.ink3)
                }
              }, {
                menu = false
                scope.launch { try { store.send(cid, MAKE_NOTE, emptyList()) } catch (e: Exception) { error = e.message } }
              })
            }
            // This menu only shows on a chat without a page.
            else if (c.kind != "view") DropdownMenuItem({
              Column {
                T("Make a page", 15)
                T("A living page of what matters here: the plan, decisions, steps, what's left.", 12, color = P.ink3)
              }
            }, {
              menu = false
              scope.launch { try { store.send(cid, MAKE_PAGE, emptyList()) } catch (e: Exception) { error = e.message } }
            })
            DropdownMenuItem({ CompactLabel(c) }, { menu = false; compactChat(ctx, scope, cid) })
            if (c.status == "active") DropdownMenuItem({ T("Done with this chat", 15) }, {
              menu = false
              scope.launch { try { Net.fire("POST", "/api/chats/$cid/done") } catch (_: Exception) {}; load() }
            }) else DropdownMenuItem({ T("Reopen", 15) }, {
              menu = false
              scope.launch { try { Net.fire("POST", "/api/chats/$cid/reopen") } catch (_: Exception) {}; load() }
            })
          }
        }
        CloseOver()
      }
    }
    if (chat?.status == "done") {
      Row(Modifier.fillMaxWidth().background(P.tint).padding(horizontal = 22.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(Icons.Outlined.CheckCircle, null, tint = P.ink3, modifier = Modifier.size(18.dp))
        T("Done${chat?.outcome?.let { " · $it" } ?: ""}", 13, color = P.ink3, lines = 2, modifier = Modifier.weight(1f))
        T("Reopen", 14, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap {
          scope.launch { try { Net.fire("POST", "/api/chats/$cid/reopen") } catch (_: Exception) {}; load() }
        })
      }
    }
    chat?.parent?.let { parent ->
      Row(
        Modifier.fillMaxWidth().background(P.tint).tap { router.push(Route.Chat(parent.id)) }.padding(horizontal = 22.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Icon(Icons.Outlined.CallSplit, null, tint = P.ink3, modifier = Modifier.size(18.dp))
        T("From ${parent.title}", 13, color = P.ink3, lines = 1, modifier = Modifier.weight(1f))
        Icon(Icons.Outlined.ChevronRight, null, tint = P.ink3, modifier = Modifier.size(18.dp))
      }
    }
    if (title == null && !over) chat?.view?.let { FromView(it) }
    LazyColumn(
      Modifier.weight(1f).fillMaxWidth(), state = list,
      contentPadding = PaddingValues(horizontal = 22.dp, vertical = 20.dp),
      verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
      error?.let { item { Dim(it, P.red) } }
      if (items.isEmpty() && streaming.isEmpty() && empty != null) item { T(empty, 16, color = P.ink3, line = 24) }
      items(groups, key = { it.first().id }) { g ->
        if (g.first().role == "tool") ToolRun(g) else ItemView(g.first(), cid, chat?.title ?: "Reply", g.first().id in hear)
      }
      items(streaming.entries.sortedBy { it.key }.map { it.value }) { Markdown(it, cid) }
      items(approvals, key = { it.id }) { ApprovalCard(it) }
      item {
        if (busy && streaming.isEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
          CircularProgressIndicator(Modifier.size(14.dp), color = P.ink3, strokeWidth = 2.dp)
          T("Working…", 14, color = P.ink4)
        }
      }
      item { Spacer(Modifier.size(1.dp)) }
    }
    Box(Modifier.padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 8.dp)) {
      Composer(placeholder = "Reply", busy = busy, draft = "chat:${cid ?: "new"}", chatId = cid, quote = quote, onQuoteUsed = onQuoteUsed, onStop = cid?.let { c -> { scope.launch { store.stop(c) } } }) { text, files ->
        val c = id ?: chatId
        if (c != null) store.send(c, text, files)
        else { id = store.newChat(text, files = files); load() }
      }
    }
  }
}

private fun cost(c: ChatSummary): String {
  val t = c.usage.inputTokens + (c.usage.cacheReadTokens ?: 0) + (c.usage.cacheWriteTokens ?: 0)
  val tokens = if (t >= 1_000_000) "%.1fM".format(t / 1e6) else if (t >= 1000) "${t / 1000}k" else "$t"
  val usd = if (c.usage.costUsd < 0.01) "under 1¢" else "$%.2f".format(c.usage.costUsd)
  // OpenCode doesn't report usage, so show just the model rather than "0 in".
  return if (t == 0L) c.modelLabel else "${c.modelLabel} · $tokens in · $usd"
}

/** Pick the engine and model for a chat (as the web's chat menu does). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelSheet(
  engine: String,
  model: String,
  onClose: () -> Unit,
  auto: AutoRoute? = null,
  onAuto: (() -> Unit)? = null,
  note: String = "Switching engine hands the chat over with its transcript.",
  onPick: (String, String) -> Unit,
) {
  var models by remember { mutableStateOf<Map<String, List<ModelOption>>>(emptyMap()) }
  LaunchedEffect(Unit) { models = try { Net.get("/api/models") } catch (_: Exception) { emptyMap() } }
  ModalBottomSheet(onDismissRequest = onClose, containerColor = P.surface) {
    LazyColumn(Modifier.fillMaxHeight(0.7f).padding(horizontal = 22.dp)) {
      if (onAuto != null) item {
        Row(Modifier.fillMaxWidth().tap { onAuto() }.padding(top = 14.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
          T("Auto", 16, color = if (auto != null) P.accent else P.ink, modifier = Modifier.weight(1f))
          if (auto != null) Icon(Icons.Outlined.Check, null, tint = P.accent)
        }
        Dim(auto?.reason?.let { "Now $it." } ?: "Picks the model and effort for the work, on whichever subscription has more left.")
      }
      for ((e, name) in listOf("claude" to "Claude", "codex" to "ChatGPT (Codex)", "opencode" to "OpenCode Go (free models)")) {
        item { T(name.uppercase(), 12, FontWeight.SemiBold, color = P.ink3, modifier = Modifier.padding(top = 14.dp, bottom = 4.dp)) }
        items(models[e].orEmpty()) { m ->
          val on = auto == null && engine == e && model.substringBefore('@') == m.id
          Row(Modifier.fillMaxWidth().tap { onPick(e, m.id) }.padding(vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
            T(m.label, 16, color = if (on) P.accent else P.ink, modifier = Modifier.weight(1f))
            if (on) Icon(Icons.Outlined.Check, null, tint = P.accent)
          }
        }
      }
      item { Dim(if (models.isEmpty()) "Loading models…" else note, modifier = Modifier.padding(vertical = 16.dp)) }
    }
  }
}

private val LEVELS = listOf(
  Triple(1, "Quick", "Lookups, short answers (Sonnet, GPT 6.1 Terra)"),
  Triple(2, "Normal", "Most chats (Sonnet 5.5, GPT 6.2 Sol)"),
  Triple(3, "Hard", "Real reasoning, specced work (Opus 5.5, GPT 6.3 Astra low)"),
  Triple(4, "Hardest", "Broad or loose work, costly system-wide changes (Opus high, Astra)"),
)

/** "Auto model: wrong choice": the level this chat needs and whether Auto should wait; re-routes the chat now. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AutoLabelSheet(auto: AutoRoute, onClose: () -> Unit, onSave: (Int, Boolean) -> Unit) {
  var tier by remember { mutableStateOf(auto.label?.tier ?: auto.tier ?: 2) }
  var wait by remember { mutableStateOf(auto.label?.wait ?: !auto.decided) }
  ModalBottomSheet(onDismissRequest = onClose, containerColor = P.surface) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 22.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      T("Auto model: wrong choice", 18, FontWeight.SemiBold)
      Dim("What this chat needs. It changes the model now and is saved to tune Auto.")
      for ((t, name, sub) in LEVELS) {
        val on = tier == t
        Row(
          Modifier.fillMaxWidth().background(if (on) P.tint else Color.Transparent, RoundedCornerShape(12.dp)).tap { tier = t }.padding(10.dp),
          verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          RadioButton(on, { tier = t }, colors = RadioButtonDefaults.colors(selectedColor = P.accent, unselectedColor = P.ink3))
          Column(Modifier.weight(1f)) {
            T("$t · $name", 16)
            T(sub, 13, color = P.ink3)
          }
        }
      }
      ToggleRow("Wait", "More is coming: Auto decides again from your next message. Until then it runs this level, at most Normal.", on = wait) { wait = it }
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Pill("Save") { onSave(tier, wait) }
        Pill("Cancel", PillKind.Plain) { onClose() }
      }
    }
  }
}

/** Runs of tool calls fold into one line. */
private fun group(items: List<ChatItem>): List<List<ChatItem>> {
  val out = mutableListOf<MutableList<ChatItem>>()
  for (it in items) {
    if (it.role == "tool" && out.lastOrNull()?.first()?.role == "tool") out.last().add(it) else out.add(mutableListOf(it))
  }
  return out
}

@Composable
private fun ToolRun(tools: List<ChatItem>) {
  var open by remember { mutableStateOf(false) }
  Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (t in if (open) tools else tools.takeLast(1)) {
      val tool = t.tool ?: continue
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(6.dp).background(if (tool.status == "failed") P.red else if (tool.status == "running") P.accent else P.ink4, CircleShape))
        T("${tool.name} ${tool.title.split("/").takeLast(2).joinToString("/")}", 12, family = Fonts.mono, color = P.ink4, lines = 1)
      }
    }
    if (tools.size > 1 && !open) T("${tools.size} steps", 13, color = P.ink4, modifier = Modifier.tap { open = true })
  }
}

@Composable
private fun ItemView(item: ChatItem, chatId: String?, /** What the player calls it, and whether it has a speaker. */ title: String = "Reply", hear: Boolean = false) {
  val ctx = androidx.compose.ui.platform.LocalContext.current
  when (item.role) {
    // Your own messages sit on the right and may use the whole width but a 48 dp gutter, as on the iPhone. (Two
    // weighted children in a Row would cap the bubble at half the width and leave it short of the right edge.)
    "user" -> Box(Modifier.fillMaxWidth().padding(start = 48.dp)) {
      Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (f in item.files.orEmpty()) {
          Row(Modifier.border(1.dp, P.rule, RoundedCornerShape(12.dp)).tap(f.path != null && chatId != null) { Files.open(ctx, chatId!!, f.path!!) }.padding(vertical = 7.dp, horizontal = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (f.mime.startsWith("image/")) Icons.Outlined.Image else Icons.Outlined.Description, null, tint = P.ink2, modifier = Modifier.size(16.dp))
            T(f.name, 13, color = P.ink2)
          }
        }
        if (item.text.isNotEmpty()) SelectionContainer {
          T(item.text, 16, color = P.ink, line = 23, modifier = Modifier.background(P.tint, RoundedCornerShape(18.dp)).padding(vertical = 10.dp, horizontal = 16.dp))
        }
      }
    }
    "assistant" -> Column {
      val source = ReadSource(item.id, title, item.text, chatId?.let { "lifeos://chat/$it" })
      CompositionLocalProvider(LocalRead provides source) { Markdown(item.text, chatId) }
      if (hear) ReadButton(source, modifier = Modifier.offset(x = (-9).dp))
    }
    "error" -> Dim(item.text, P.red)
    else -> Dim(item.text)
  }
}

/** The Compact menu item: what it does, and how full the chat is when known. */
@Composable
private fun CompactLabel(chat: ChatSummary) = Column {
  T("Compact the conversation", 15)
  T("${chat.fullness}Earlier messages become a summary; the transcript and page stay.", 12, color = P.ink3)
}

/** Compact a chat now: its earlier messages become a summary. Says so if it can't. */
private fun compactChat(ctx: android.content.Context, scope: kotlinx.coroutines.CoroutineScope, chatId: String) {
  scope.launch {
    try { Net.fire("POST", "/api/chats/$chatId/compact") } catch (e: Exception) {
      android.widget.Toast.makeText(ctx, "Couldn't compact: ${e.message}", android.widget.Toast.LENGTH_LONG).show()
    }
  }
}

/**
 * A page's options (as the web's): regenerate it, make a lesson a course, its chat's files, done or reopen, and the
 * model. Replaces the lone Files button, so a chat with a page keeps its menu.
 */
@Composable
fun PageMenu(chatId: String, chat: ChatSummary?, course: Boolean, editing: Boolean? = null, onEditing: (Boolean) -> Unit = {}) {
  val store = LocalStore.current
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  val ctx = androidx.compose.ui.platform.LocalContext.current
  var open by remember { mutableStateOf(false) }
  var picking by remember { mutableStateOf(false) }
  fun send(text: String) = scope.launch { try { store.send(chatId, text, emptyList()) } catch (_: Exception) {} }
  fun post(path: String) = scope.launch {
    try { Net.fire("POST", "/api/chats/$chatId/$path") } catch (_: Exception) {}
    store.refreshChats()
  }
  if (chat == null) {
    BarIcon(Icons.Outlined.Folder, "Chat files") { router.push(Route.Files(chatId)) }
    return
  }
  var labelling by remember { mutableStateOf(false) }
  val auto = chat.auto
  if (labelling && auto != null) AutoLabelSheet(auto, { labelling = false }) { tier, wait ->
    labelling = false
    scope.launch {
      try { Net.fire("POST", "/api/chats/$chatId/auto-label", AutoLabel(tier, wait)) } catch (_: Exception) {}
      store.refreshChats()
    }
  }
  if (picking) ModelSheet(chat.engine, chat.model, { picking = false }, chat.auto, {
    picking = false
    scope.launch {
      try { Net.fire("PATCH", "/api/chats/$chatId", mapOf("auto" to true)) } catch (_: Exception) {}
      store.refreshChats()
    }
  }) { engine, model ->
    picking = false
    scope.launch {
      try { Net.fire("PATCH", "/api/chats/$chatId", mapOf("engine" to engine, "model" to model)) } catch (_: Exception) {}
      store.refreshChats()
    }
  }
  Box {
    BarIcon(Icons.Outlined.MoreHoriz, "Page options") { open = true }
    DropdownMenu(open, { open = false }, containerColor = P.surface) {
      DropdownMenuItem({ T("Regenerate the page", 15) }, {
        open = false
        send(
          if (course) "Regenerate page.md: keep the course outline and the chapters I have marked done (see learn.json), rewrite the other chapters fresh."
          else "Regenerate page.md from scratch: same subject and goal, a fresh and better explanation that uses what we have talked about and my gaps.",
        )
      })
      // Edit mode: a pencil beside each section, to change it yourself.
      if (editing != null) DropdownMenuItem({ T(if (editing) "Stop editing" else "Edit the page", 15) }, { open = false; onEditing(!editing) })
      if (chat.kind == "learn" && !course) DropdownMenuItem({ T("Make it a course", 15) }, {
        open = false
        send("Turn this into a course: plan the whole subject as chapters and rewrite page.md as a course (intro, ## Outline, then ## Chapter 1 from what is already here). Write only Chapter 1 now.")
      })
      DropdownMenuItem({ T("Files", 15) }, { open = false; router.push(Route.Files(chatId)) })
      DropdownMenuItem({ CompactLabel(chat) }, { open = false; compactChat(ctx, scope, chatId) })
      if (chat.status == "active") DropdownMenuItem({ T(if (chat.kind == "learn") "Mark as done" else "Done with this chat", 15) }, { open = false; post("done") })
      else DropdownMenuItem({ T("Reopen", 15) }, { open = false; post("reopen") })
      DropdownMenuItem({ T("Model: ${chat.modelLabel}", 15) }, { open = false; picking = true })
    }
  }
}
