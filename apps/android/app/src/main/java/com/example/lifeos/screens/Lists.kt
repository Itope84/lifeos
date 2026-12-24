package com.example.lifeos.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.serialization.Serializable
import com.example.lifeos.core.AutoRoute
import com.example.lifeos.core.ChatSummary
import com.example.lifeos.core.Me
import com.example.lifeos.core.Net
import com.example.lifeos.core.NoteSummary
import com.example.lifeos.core.Route
import com.example.lifeos.ui.AddLink
import com.example.lifeos.ui.BarLink
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.ListRow
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.SectionBlock
import com.example.lifeos.ui.Segments
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.shortModel
import com.example.lifeos.ui.tap

/** Every chat, newest first: start one (in a repo, for people with shell access), filter Active / Done / All. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatsScreen() {
  val store = LocalStore.current
  val router = LocalRouter.current
  var filter by remember { mutableStateOf("active") }
  var me by remember { mutableStateOf<Me?>(null) }
  var repo by remember { mutableStateOf<String?>(null) }
  var picking by remember { mutableStateOf(false) }
  // Engine and model for the next chat, as on the web: null until picked, so the setting applies.
  var pick by remember { mutableStateOf<Pair<String, String>?>(null) }
  var autoPick by remember { mutableStateOf<Boolean?>(null) }
  var pickingModel by remember { mutableStateOf(false) }
  val scope = rememberCoroutineScope()
  var revealed by remember(filter) { mutableStateOf<String?>(null) }
  var deleting by remember { mutableStateOf<ChatSummary?>(null) }
  var actionError by remember { mutableStateOf<String?>(null) }
  var updating by remember { mutableStateOf(false) }

  fun change(chat: ChatSummary, delete: Boolean = false) {
    if (updating) return
    revealed = null
    updating = true
    actionError = null
    scope.launch {
      try {
        if (delete) Net.fire("DELETE", "/api/chats/${chat.id}")
        else Net.fire("POST", "/api/chats/${chat.id}/done", mapOf("wrapUp" to false))
        store.refreshChats()
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        actionError = e.message
      } finally {
        updating = false
      }
    }
  }
  PanelChat(null)
  LaunchedEffect(Unit) { me = try { Net.get("/api/me") } catch (_: Exception) { null } }
  val list = store.chats.filter { it.kind == "chat" && (filter == "all" || it.status == filter) }.sortedByDescending { it.updatedAt }
  val settings = me?.settings
  val auto = autoPick ?: (settings?.auto == true)
  val next = pick ?: settings?.let { s -> s.defaults[s.defaultEngine]?.let { s.defaultEngine to it } }
  Screen(bar = { TopBar("Chats", "${list.size} ${if (filter == "all") "" else filter}") { SearchButton(SearchIn.Chats) } }) {
    item {
      Composer(placeholder = repo?.let { "What should we do in $it?" } ?: "Start a chat", sendLabel = "Start", draft = "chats") { t, files ->
        val own = pick.takeIf { !auto }
        val id = store.newChat(t, files = files, cwd = repo, engine = own?.first, model = own?.second, auto = if (auto) true else null)
        repo = null
        pick = null
        autoPick = null
        router.push(Route.Chat(id))
      }
    }
    if (next != null) item {
      T("Model: ${if (auto) "Auto" else shortModel(next.second)} · change", 15, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { pickingModel = true })
    }
    if (me?.person?.shell == true) item {
      T(repo?.let { "In ~/repos/$it · change" } ?: "+ Chat in a repo", 15, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { if (repo != null) repo = null else picking = true })
    }
    item { Segments(listOf("active" to "Active", "done" to "Done", "all" to "All"), filter) { filter = it } }
    item {
      Column {
        (actionError ?: store.error)?.let { Dim(it, P.red) }
        for (c in list) key(c.id) {
          SwipeChatRow(
            chat = c,
            waiting = store.approvals.count { it.chatId == c.id },
            revealed = revealed == c.id,
            onReveal = { open ->
              if (open) revealed = c.id else if (revealed == c.id) revealed = null
            },
            onDone = { change(c) },
            onDelete = {
              if (!updating) {
                revealed = null
                deleting = c
              }
            },
            onClick = {
              if (revealed != null) revealed = null else router.push(Route.Chat(c.id))
            },
          )
        }
        if (list.isEmpty()) Dim("Nothing here yet.")
      }
    }
  }
  deleting?.let { chat ->
    AlertDialog(
      onDismissRequest = { deleting = null },
      containerColor = P.surface,
      title = { T("Delete chat?", 18, FontWeight.Bold) },
      text = { T("“${chat.title}” and its files will be deleted.", 15, color = P.ink2) },
      confirmButton = {
        Pill("Delete", PillKind.Danger) {
          deleting = null
          change(chat, delete = true)
        }
      },
      dismissButton = { Pill("Cancel", PillKind.Plain) { deleting = null } },
    )
  }
  if (pickingModel && next != null) ModelSheet(
    next.first, next.second, { pickingModel = false }, if (auto) AutoRoute(false) else null,
    { autoPick = true; pick = null; pickingModel = false }, "Used for the chat you start next.",
  ) { engine, model -> pick = engine to model; autoPick = false; pickingModel = false }
  if (picking) {
    var repos by remember { mutableStateOf<List<String>?>(null) }
    LaunchedEffect(Unit) { repos = try { Net.get("/api/repos") } catch (_: Exception) { emptyList() } }
    ModalBottomSheet(onDismissRequest = { picking = false }, containerColor = P.surface) {
      LazyColumn(Modifier.fillMaxHeight(0.7f).padding(horizontal = 20.dp)) {
        val r = repos
        if (r == null) item { Dim("Loading…") }
        else items(r) { name -> ListRow(name, onClick = { repo = name; picking = false }) }
      }
    }
  }
}

@Composable
private fun SwipeChatRow(
  chat: ChatSummary,
  waiting: Int,
  revealed: Boolean,
  onReveal: (Boolean) -> Unit,
  onDone: () -> Unit,
  onDelete: () -> Unit,
  onClick: () -> Unit,
) {
  val active = chat.status == "active"
  val doneWidth = 108.dp
  val deleteWidth = 76.dp
  val width = if (active) doneWidth + deleteWidth else deleteWidth
  val maxOffset = with(LocalDensity.current) { width.toPx() }
  val threshold = with(LocalDensity.current) { 32.dp.toPx() }
  val reveal by rememberUpdatedState(onReveal)
  var drag by remember { mutableStateOf(0f) }
  var dragging by remember { mutableStateOf(false) }
  val restingOffset by animateFloatAsState(if (revealed) -maxOffset else 0f, label = "Chat actions")
  val offset = if (dragging) drag else restingOffset

  Box(Modifier.fillMaxWidth().clipToBounds()) {
    if (offset < 0f) {
      Box(Modifier.matchParentSize(), contentAlignment = Alignment.CenterEnd) {
        Row(Modifier.width(width).fillMaxHeight()) {
          if (active) ChatSwipeAction("Mark done", doneWidth, P.accent, onDone)
          ChatSwipeAction("Delete", deleteWidth, P.red, onDelete)
        }
      }
    }
    Box(
      Modifier.offset { IntOffset(offset.roundToInt(), 0) }
        .background(P.canvas)
        .pointerInput(revealed, maxOffset, threshold) {
          detectHorizontalDragGestures(
            onDragStart = {
              drag = if (revealed) -maxOffset else 0f
              dragging = true
            },
            onDragEnd = {
              val boundary = if (revealed) -maxOffset + threshold else -threshold
              reveal(drag < boundary)
              dragging = false
            },
            onDragCancel = { dragging = false },
          ) { _, distance ->
            drag = (drag + distance).coerceIn(-maxOffset, 0f)
          }
        }
        .semantics {
          customActions = buildList {
            if (active) add(CustomAccessibilityAction("Mark done") { onDone(); true })
            add(CustomAccessibilityAction("Delete") { onDelete(); true })
          }
        },
    ) { ChatRow(chat, waiting, onClick) }
  }
}

@Composable
private fun ChatSwipeAction(label: String, width: Dp, color: Color, onClick: () -> Unit) {
  Box(
    Modifier.width(width).fillMaxHeight().background(color).tap(onClick = onClick),
    contentAlignment = Alignment.Center,
  ) { T(label, 14, FontWeight.SemiBold, color = P.canvas) }
}

@Composable
fun ChatRow(chat: ChatSummary, waiting: Int, onClick: () -> Unit) {
  val w = maxOf(waiting, chat.waiting ?: 0)
  ListRow(
    chat.title, chat.updatedAt,
    detail = if (w > 0) "Needs you: $w to approve" else if (chat.busy == true) "Working…" else chat.lastReply.orEmpty(),
    dot = if (w > 0) P.amber else if (chat.busy == true) P.accent else null,
    onClick = onClick,
  )
}

/** Topics to learn: each is a chat whose page is the lesson. Grouped by course, newest first. */
@Composable
fun LearnScreen() {
  val store = LocalStore.current
  val router = LocalRouter.current
  var showDone by remember { mutableStateOf(false) }
  PanelChat(null)
  val topics = store.chats.filter { it.kind == "learn" }.sortedByDescending { it.updatedAt }
  val active = topics.filter { it.status == "active" }
  val done = topics.filter { it.status != "active" }
  Screen(bar = { TopBar("Learning", "${active.size} topics") }) {
    item {
      Composer(placeholder = "What do you want to learn?", sendLabel = "Learn", draft = "learn") { t, files ->
        router.push(Route.Chat(store.newChat(learnPrompt(t.ifEmpty { "what is in the attached files" }), kind = "learn", files = files)))
      }
    }
    for ((course, list) in group(active)) item {
      SectionBlock(course) { Column { for (t in list) TopicRow(t) } }
    }
    if (done.isNotEmpty()) item {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        T("${if (showDone) "Hide" else "Show"} ${done.size} finished", 15, FontWeight.SemiBold, color = P.ink3, modifier = Modifier.tap { showDone = !showDone })
        if (showDone) Column { for (t in done) TopicRow(t) }
      }
    }
    if (topics.isEmpty()) item { Dim("No topics yet.") }
  }
}

/** Course series (course ids) together, in order; single topics under "Topics", first. */
private fun group(list: List<ChatSummary>): List<Pair<String, List<ChatSummary>>> {
  val by = linkedMapOf<String, MutableList<ChatSummary>>()
  for (t in list) {
    val m = Regex("^learn-(.+)-(\\d{2})-").find(t.id)
    val key = m?.groupValues?.get(1)?.replace("-", " ")?.replaceFirstChar { it.uppercase() } ?: "Topics"
    by.getOrPut(key) { mutableListOf() }.add(t)
  }
  return by.entries.sortedWith(compareBy({ it.key != "Topics" }, { it.key }))
    .map { (k, v) -> k to if (k == "Topics") v else v.sortedBy { it.id } }
}

@Composable
private fun TopicRow(t: ChatSummary) {
  val router = LocalRouter.current
  ListRow(t.title, t.updatedAt, t.lastReply, detailLines = 2, titleLines = 2, onClick = { router.push(Route.Chat(t.id)) }) {
    t.course?.let { c ->
      Row(Modifier.padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(3.dp).background(P.select, CircleShape)) {
          Box(Modifier.fillMaxWidth(c.done.toFloat() / maxOf(1, c.total)).height(3.dp).background(P.accent, CircleShape))
        }
        T("Course · ${c.done} of ${c.total}", 13, color = P.ink4)
      }
    }
  }
}

@Serializable private data class Dump(val text: String)

/** Notes with their one-line summaries, and a box to dump a thought into. */
@Composable
fun NotebooksScreen() {
  val store = LocalStore.current
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  var notes by remember { mutableStateOf<List<NoteSummary>?>(null) }
  var note by remember { mutableStateOf("") }
  var error by remember { mutableStateOf<String?>(null) }
  PanelChat(null)
  LaunchedEffect(store.notebooksVersion) {
    try { notes = Net.get("/api/notebooks"); error = null } catch (e: Exception) { error = e.message }
  }
  var creating by remember { mutableStateOf<Whose?>(null) }
  // A notebook's sub-notes are inside it.
  val tops = notes.orEmpty().filter { it.parent == null }
  val mine = tops.filter { it.scope == "mine" }
  val shared = tops.filter { it.scope == "shared" }
  val kept = tops.filter { it.scope == "private" }
  val locked = kept.filter { it.locked }
  fun about(n: NoteSummary): String {
    val within = notes.orEmpty().count { it.parent == n.id }
    return if (within == 0) n.summary else "$within note${if (within == 1) "" else "s"} in it. ${n.summary}"
  }
  Screen(bar = { TopBar("Notebooks", notes?.let { "${tops.size}" }) {
    SearchButton(SearchIn.Notes)
    Spacer(Modifier.width(18.dp))
    BarLink("New") { creating = Whose.Mine }
  } }) {
    item {
      Composer(placeholder = "Dump a thought (the morning run files it)", attach = false, draft = "notebooks") { t, _ ->
        Net.fire("POST", "/api/notebooks/dump", Dump(t))
        note = "Kept in your Inbox."
        scope.launch { delay(2500); note = "" }
      }
    }
    if (note.isNotEmpty()) item { Dim(note) }
    error?.let { item { Dim(it, P.red) } }
    item {
      SectionBlock("Mine") {
        Column { for (n in mine) ListRow(n.title, n.updatedAt, about(n), detailLines = 2, onClick = { router.push(Route.Note(n.scope, n.slug)) }) }
        AddLink("New notebook") { creating = Whose.Mine }
      }
    }
    if (kept.isNotEmpty()) item {
      SectionBlock("Private") {
        if (locked.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          Icon(Icons.Outlined.Lock, null, tint = P.ink3, modifier = Modifier.size(18.dp))
          Dim("${locked.size} notebook${if (locked.size == 1) "" else "s"}. ${locked[0].summary}")
        } else {
          Dim("Only you. The AI can’t read these.")
          Column { for (n in kept) ListRow(n.title, n.updatedAt, about(n), detailLines = 2, onClick = { router.push(Route.Note(n.scope, n.slug)) }) }
          AddLink("New private notebook") { creating = Whose.Private }
        }
      }
    }
    item {
      SectionBlock("Shared with the household") {
        Column { for (n in shared) ListRow(n.title, n.updatedAt, about(n), detailLines = 2, onClick = { router.push(Route.Note(n.scope, n.slug)) }) }
        AddLink("New shared notebook") { creating = Whose.Shared }
      }
    }
  }
  creating?.let { NewNotebook(it) { creating = null } }
}
