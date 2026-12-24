package com.example.lifeos.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.core.Router
import com.example.lifeos.core.ViewChats
import com.example.lifeos.core.ViewHost
import com.example.lifeos.core.ViewLink
import com.example.lifeos.core.ViewNote
import com.example.lifeos.core.ViewThread
import com.example.lifeos.ui.BarIcon
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.P
import com.example.lifeos.ui.ReadingBar
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.ago
import com.example.lifeos.ui.hairline
import com.example.lifeos.ui.tap

/**
 * A view's chats and their notebook, over it (ViewChats.swift): write to start another chat, or pick one up. A button
 * in the view opens straight onto its own. Everything opened from here stays here, so closing it is always back at the
 * view. [leave] closes it and (with a link) goes there, out of the view.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ViewChatsSheet(host: ViewHost, start: Route?, leave: (Uri?) -> Unit) {
  val now = rememberUpdatedState(leave)
  // The sheet's own stack; the list is under whatever it starts on.
  val over = remember { Router(host.id, start) { now.value(it) } }
  ModalBottomSheet(
    onDismissRequest = over::close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = P.side, dragHandle = null,
  ) {
    CompositionLocalProvider(LocalRouter provides over) {
      val top = over.top()
      BackHandler(top != null) { over.back() }
      Column(Modifier.fillMaxHeight(0.9f).imePadding()) {
        Box(Modifier.weight(1f)) { if (top == null) ChatList(host) else RouteScreen(top) }
        ReadingBar { over.open(it) }
      }
    }
  }
}

/** Closes what's over a view; nothing anywhere else. */
@Composable
internal fun CloseOver() {
  val router = LocalRouter.current
  if (router.overView != null) BarIcon(Icons.Outlined.Close, "Close", router::close)
}

/** A chat over a view: its conversation, whatever else it has. */
@Composable
internal fun OverChat(id: String) =
  Conversation(id, null, "Say what you need. This chat has the details from the view.", null, over = true)

@Composable
private fun ChatList(host: ViewHost) {
  val store = LocalStore.current
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  var all by remember { mutableStateOf<ViewChats?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(store.viewsVersion, store.listVersion, store.notebooksVersion) {
    try { all = Net.get("/api/views/${host.id}/chats"); error = null } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message }
  }
  // It opens whatever the server answers: what's on the screen is only a help.
  val open = { id: String -> scope.launch { host.saw(id); router.push(Route.Chat(id)) }; Unit }
  Column(Modifier.fillMaxSize()) {
    TopBar("Chats") { CloseOver() }
    LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 22.dp)) {
      val got = all
      if (got == null) error?.let { item { Dim(it, P.red, Modifier.padding(vertical = 20.dp)) } }
      else {
        item { NotebookRow(got.note) { Router.note(got.note.id)?.let(router::push) } }
        if (got.chats.isEmpty()) item {
          T(
            "Ask about this view or what’s in it. Each chat stands alone, so start another for another subject.", 16,
            color = P.ink3, line = 24, modifier = Modifier.padding(vertical = 20.dp),
          )
        }
        items(got.chats, key = { it.id }) { ThreadRow(it, it.title) { open(it.id) } }
        got.main?.let { m ->
          item {
            Box(Modifier.padding(top = if (got.chats.isEmpty()) 0.dp else 14.dp)) {
              ThreadRow(m, "Changes to this view", Icons.Outlined.AutoFixHigh) { open(m.id) }
            }
          }
        }
      }
    }
    Box(Modifier.padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 8.dp)) {
      Composer(placeholder = "Start a chat", draft = "view-chats:${host.id}") { text, files -> host.ask(text, files).chatId?.let { router.push(Route.Chat(it)) } }
    }
  }
}

@Composable
private fun NotebookRow(n: ViewNote, onClick: () -> Unit) = Row(
  Modifier.fillMaxWidth().hairline(P.rule).tap(onClick = onClick).heightIn(min = 60.dp).padding(vertical = 10.dp),
  verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
  Icon(Icons.Outlined.Book, null, tint = P.ink3, modifier = Modifier.size(18.dp))
  Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
    T("Notebook", 16, FontWeight.Medium, lines = 1)
    val what = if (n.updatedAt == null) "Nothing in it yet" else if (n.notes == 0) n.title else "${n.title} · ${n.notes} note${if (n.notes == 1) "" else "s"}"
    T(what, 14, color = P.ink4, lines = 1)
  }
  n.updatedAt?.let { T(ago(it), 14, color = P.ink4) }
}

@Composable
private fun ThreadRow(chat: ViewThread, title: String, icon: ImageVector? = null, onClick: () -> Unit) {
  val busy = LocalStore.current.busy[chat.id] ?: chat.busy
  Row(
    Modifier.fillMaxWidth().hairline(P.rule).tap(onClick = onClick).heightIn(min = 60.dp).padding(vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    if (icon != null) Icon(icon, null, tint = P.ink3, modifier = Modifier.size(18.dp))
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
      T(title, 16, FontWeight.Medium, lines = 1)
      val under = if (busy) "Working…" else chat.last
      if (under != null) T(under, 14, color = P.ink4, lines = 1)
    }
    if (busy) CircularProgressIndicator(Modifier.size(16.dp), color = P.ink3, strokeWidth = 2.dp)
    else T(ago(chat.updatedAt), 14, color = P.ink4)
  }
}

/** On a chat that was opened from a view: the way back to it. */
@Composable
internal fun FromView(view: ViewLink, modifier: Modifier = Modifier) {
  val router = LocalRouter.current
  Row(
    modifier.fillMaxWidth().background(P.tint).tap { router.open(Uri.parse("lifeos://view/${view.id}")) }
      .semantics { contentDescription = "From the view ${view.name}" }.padding(horizontal = 22.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Icon(Icons.Outlined.GridView, null, tint = P.ink3, modifier = Modifier.size(18.dp))
    T("From ${view.name}", 13, color = P.ink3, lines = 1, modifier = Modifier.weight(1f))
    Icon(Icons.Outlined.ChevronRight, null, tint = P.ink3, modifier = Modifier.size(18.dp))
  }
}
