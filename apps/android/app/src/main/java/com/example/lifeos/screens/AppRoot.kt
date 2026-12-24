@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.example.lifeos.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.School
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.School
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.example.lifeos.MainActivity
import com.example.lifeos.core.AppTab
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.core.Router
import com.example.lifeos.core.Session
import com.example.lifeos.core.Store
import com.example.lifeos.ui.P
import com.example.lifeos.ui.ReadingBar
import com.example.lifeos.ui.T
import com.example.lifeos.ui.hairline
import com.example.lifeos.ui.tap

/** What the round Chat button opens: today's agent on most pages, a topic's own chat beside its page. */
class Panel {
  /** "home" or a chat id; null hides the button. */
  var chat by mutableStateOf<String?>("home")
  var open by mutableStateOf(false)
  /** The search box, open on everything or on what the page it was opened from lists; null is shut. */
  var search by mutableStateOf<SearchIn?>(null)
  /** A passage from a page to ask about ("Ask in chat"), waiting to go into the panel's box. */
  var quote by mutableStateOf<String?>(null)
}

val LocalStore = staticCompositionLocalOf<Store> { error("no store") }
val LocalRouter = staticCompositionLocalOf<Router> { error("no router") }
val LocalPanel = staticCompositionLocalOf<Panel> { error("no panel") }
val LocalSession = staticCompositionLocalOf<Session> { error("no session") }
val LocalActivity = staticCompositionLocalOf<MainActivity> { error("no activity") }

/** Sets which chat the Chat button opens while a screen is showing. */
@Composable
fun PanelChat(chat: String?) {
  val panel = LocalPanel.current
  // Over a view there is no such button; the screens under it keep theirs.
  if (LocalRouter.current.overView != null) return
  LaunchedEffect(chat) { panel.chat = chat }
}

@Composable
fun AppRoot(act: MainActivity) {
  val session = act.session
  CompositionLocalProvider(LocalSession provides session, LocalActivity provides act) {
    Box(Modifier.fillMaxSize().background(P.canvas)) {
      // A QR link signs this phone in (or adds the outside certificate) wherever it lands.
      LaunchedEffect(act.link) {
        val l = act.link ?: return@LaunchedEffect
        if (l.host == "enrol") { act.link = null; session.enrolFrom(l) }
      }
      if (!session.signedIn) SignInScreen() else Signed(act, session)
    }
  }
}

@Composable
private fun Signed(act: MainActivity, session: Session) {
  val scope = rememberCoroutineScope()
  val store = remember(session.token) { Store(session, scope) }
  val router = remember(session.token) { Router() }
  val panel = remember(session.token) { Panel() }
  LaunchedEffect(store) {
    Net.probe()
    store.start()
    act.askNotifications()
  }
  // File cards look their file up again when chats change or a turn ends.
  LaunchedEffect(store.listVersion, store.busy.values.count { it }) { com.example.lifeos.ui.fileVersion++ }
  // In the background the event stream closes, so the server notifies instead.
  val owner = LocalLifecycleOwner.current
  DisposableEffect(owner, store) {
    val obs = LifecycleEventObserver { _, e ->
      when (e) {
        Lifecycle.Event.ON_START -> { scope.launch { Net.probe() }; store.active = true }
        Lifecycle.Event.ON_STOP -> store.active = false
        else -> {}
      }
    }
    owner.lifecycle.addObserver(obs)
    onDispose { owner.lifecycle.removeObserver(obs) }
  }
  LaunchedEffect(act.link) {
    val l = act.link ?: return@LaunchedEffect
    if (l.host != "enrol") { router.open(l); act.link = null }
  }
  CompositionLocalProvider(LocalStore provides store, LocalRouter provides router, LocalPanel provides panel) {
    BackHandler(enabled = router.stack().isNotEmpty()) { router.back() }
    BackHandler(enabled = router.stack().isEmpty() && router.tab != AppTab.Home) { router.tab = AppTab.Home }
    val view = router.view
    Column(Modifier.fillMaxSize().then(if (view != null) Modifier.clearAndSetSemantics {} else Modifier).statusBarsPadding()) {
      Box(Modifier.weight(1f).imePadding()) {
        val top = router.top()
        if (top != null) RouteScreen(top) else when (router.tab) {
          AppTab.Home -> HomeScreen()
          AppTab.Chats -> ChatsScreen()
          AppTab.Views -> ViewsScreen()
          AppTab.Learn -> LearnScreen()
          AppTab.Notebooks -> NotebooksScreen()
        }
        // Home, and pages that have a chat (a chat's page or lesson, a note); not lists or Settings.
        if (panel.chat != null && !WindowInsets.isImeVisible) {
          ChatFab(Modifier.align(Alignment.BottomEnd).padding(end = 18.dp, bottom = 22.dp)) { panel.open = true }
        }
      }
      ReadingBar { router.open(it) }
      BottomNav()
    }
    // A view is over everything, the status bar too.
    AnimatedContent(
      view, Modifier.fillMaxSize(), contentKey = { it }, label = "view",
      transitionSpec = { (fadeIn(tween(180)) + scaleIn(tween(240), 0.94f)) togetherWith (fadeOut(tween(160)) + scaleOut(tween(200), 0.96f)) using null },
    ) { if (it != null) LiveView(it) }
    if (panel.open) AgentPanel()
    panel.search?.let { SearchSheet(it) }
    com.example.lifeos.ui.FilePageHost()
  }
}

/** What a stack shows for a route: a tab's, or the sheet's over a view. */
@Composable
internal fun RouteScreen(r: Route) = androidx.compose.runtime.key(r) {
  when (r) {
    is Route.Chat -> if (LocalRouter.current.overView != null) OverChat(r.id) else ChatScreen(r.id)
    Route.NewChat -> ChatScreen(null)
    is Route.Note -> NoteScreen(r.scope, r.slug)
    Route.Settings -> SettingsScreen()
    is Route.SettingsPage -> SettingsPageScreen(r.id)
    Route.Ops -> OpsScreen()
    is Route.MacBrowser -> MacBrowserScreen(r.open)
    is Route.Web -> WebScreen(r.title, r.path)
    is Route.Files -> FilesScreen(r.chat)
  }
}

@Composable
private fun BottomNav() {
  val router = LocalRouter.current
  val store = LocalStore.current
  val tabs = listOf(
    Triple(AppTab.Home, "Home", Icons.Filled.Home to Icons.Outlined.Home),
    Triple(AppTab.Chats, "Chats", Icons.Filled.Forum to Icons.Outlined.Forum),
    Triple(AppTab.Views, "Views", Icons.Filled.GridView to Icons.Outlined.GridView),
    Triple(AppTab.Learn, "Learn", Icons.Filled.School to Icons.Outlined.School),
    Triple(AppTab.Notebooks, "Notebooks", Icons.Filled.Book to Icons.Outlined.Book),
  )
  Row(Modifier.fillMaxWidth().background(P.canvas).hairline(P.rule, top = true).navigationBarsPadding().padding(top = 8.dp, bottom = 4.dp)) {
    for ((tab, label, icons) in tabs) {
      val active = router.tab == tab
      Column(
        Modifier.weight(1f).tap { if (active) router.popToRoot(tab) else router.tab = tab },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
      ) {
        Box(Modifier.width(56.dp).height(30.dp).background(if (active) P.select else Color.Transparent, CircleShape), contentAlignment = Alignment.Center) {
          Icon(if (active) icons.first else icons.second, label, tint = if (active) P.ink else P.ink3, modifier = Modifier.size(20.dp))
          if (tab == AppTab.Home && store.approvals.isNotEmpty())
            Box(Modifier.align(Alignment.TopEnd).padding(top = 3.dp, end = 12.dp).size(8.dp).background(P.accent, CircleShape))
        }
        T(label, 11, FontWeight.Medium, color = if (active) P.ink else P.ink3)
      }
    }
  }
}

/** The page's agent: a pill that says Chat, so it's clear what it opens. */
@Composable
private fun ChatFab(modifier: Modifier, onClick: () -> Unit) {
  Row(
    modifier.shadow(7.dp, CircleShape).background(P.accent, CircleShape).tap(onClick = onClick).height(52.dp).padding(horizontal = 20.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Icon(Icons.Outlined.ChatBubbleOutline, null, tint = P.onAccent, modifier = Modifier.size(20.dp))
    T("Chat", 16, FontWeight.Medium, color = P.onAccent)
  }
}

@Serializable private data class HomeId(val homeChatId: String)

/** Today's agent (or the page's own chat) in a sheet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AgentPanel() {
  val panel = LocalPanel.current
  var id by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(panel.chat) {
    id = if (panel.chat == "home") try { Net.get<HomeId>("/api/home").homeChatId } catch (_: Exception) { null } else panel.chat
  }
  ModalBottomSheet(
    onDismissRequest = { panel.open = false },
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = P.side,
    dragHandle = null,
  ) {
    Column(Modifier.fillMaxHeight(0.94f).imePadding()) {
      Box(Modifier.weight(1f)) {
        val cid = id
        if (cid == null) CircularProgressIndicator(Modifier.align(Alignment.Center), color = P.ink3)
        else Conversation(
          chatId = cid, title = "Agent",
          empty = if (panel.chat == "home") "This is your Today agent. It writes the briefing, keeps your tasks, and answers questions about your day."
          else "Ask about this page, or ask for the next one.",
          onClose = { panel.open = false },
          quote = panel.quote, onQuoteUsed = { panel.quote = null },
        )
      }
      ReadingBar()
    }
  }
}
