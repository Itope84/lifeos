@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.example.lifeos.screens

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.TouchApp
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.launch
import com.example.lifeos.core.Route
import com.example.lifeos.core.ViewAbility
import com.example.lifeos.core.ViewDetail
import com.example.lifeos.core.ViewHost
import com.example.lifeos.core.ViewPage
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind
import com.example.lifeos.ui.SectionBlock
import com.example.lifeos.ui.T
import com.example.lifeos.ui.ago
import com.example.lifeos.ui.hairline
import com.example.lifeos.ui.tap

private const val BAR = 52

/**
 * One view, full screen: its page edge to edge under a small floating bar (LiveView.swift). The wand changes it (point
 * at a thing, say what you want, compare before and after); ⋯ says what it can see and do.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LiveView(id: String) {
  val store = LocalStore.current
  val router = LocalRouter.current
  val act = LocalActivity.current
  val scope = rememberCoroutineScope()
  val dark = P.dark
  val host = remember(id) { ViewHost(id, store, act, dark) }
  var changing by remember(id) { mutableStateOf(false) }
  var about by remember(id) { mutableStateOf(false) }
  var dropping by remember(id) { mutableStateOf(false) }
  var panel by remember { mutableIntStateOf(0) }
  val close = { if (router.view == id) router.view = null }

  val detail = host.detail
  val look = detail?.view
  val page = host.page
  val fresh = (look?.version ?: 0) == 0
  val making = detail != null && page == null
  val steps = store.viewSteps[id] ?: listOfNotNull(look?.step)

  host.onOpen = { url ->
    val u = Uri.parse(url)
    if (u.scheme == "lifeos") router.open(u)
    else try { act.startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) { host.say("Nothing on this phone opens that.", bad = true) }
  }
  host.whole = !changing
  val owner = LocalLifecycleOwner.current
  DisposableEffect(host) {
    host.open()
    val obs = LifecycleEventObserver { _, e ->
      if (e == Lifecycle.Event.ON_START) host.active(true) else if (e == Lifecycle.Event.ON_STOP) host.active(false)
    }
    owner.lifecycle.addObserver(obs)
    onDispose { owner.lifecycle.removeObserver(obs); host.close(); store.seenView() }
  }
  LaunchedEffect(store.viewsVersion) { if (host.detail != null) host.load() }
  LaunchedEffect(dark) { host.look(dark) }
  LaunchedEffect(changing, host.trying) { host.point(changing && !host.trying) }
  // A change that arrives while the panel is open is shown at once.
  val draft = detail?.draft?.hash
  var seen by remember(id) { mutableStateOf<String?>(null) }
  LaunchedEffect(draft) { if (draft != null && changing && draft != seen) host.tryIt(true); seen = draft }
  Hidden(look?.hidden == true)

  fun stopChanging() { changing = false; if (!fresh) host.tryIt(false) }
  BackHandler { if (changing) stopChanging() else close() }

  val bars = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
  val foot = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
  val typing = WindowInsets.isImeVisible
  // The same ground the page works out for itself (kit.css), for what shows around it.
  val tint = look?.color ?: P.canvas
  val ground = if (look == null) P.canvas else if (dark) lerp(P.canvas, lerp(Color.White, tint, 0.72f), 0.05f) else lerp(P.canvas, tint, 0.06f)
  LaunchedEffect(bars, foot, fresh, typing) {
    host.setInsets((bars.value + BAR).toInt(), if (typing) 8 else (foot.value + if (fresh) 112 else 0).toInt())
  }

  BoxWithConstraints(
    Modifier.fillMaxSize()
      .background(if (changing) P.side else if (making) lerp(P.canvas, P.accent, 0.06f) else ground)
      // Nothing under it can be reached.
      .pointerInput(Unit) { detectTapGestures {} },
  ) {
    val density = LocalDensity.current
    val full = maxHeight
    if (page != null) {
      // While changing it, the whole screen shrinks to sit above the panel.
      val room = with(density) { panel.toDp() }
      val calm = spring<Float>(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow)
      val scale by animateFloatAsState(if (changing) ((full - bars - room - 26.dp) / full).coerceIn(0.3f, 0.62f) else 1f, calm, label = "scale")
      val out by animateFloatAsState(if (changing) 1f else 0f, calm, label = "out")
      val drawn by animateFloatAsState(if (host.drawn) 1f else 0f, tween(220), label = "drawn")
      val shape = RoundedCornerShape((44 * out.coerceAtLeast(0f)).dp)
      Box(
        Modifier.fillMaxSize()
          .graphicsLayer {
            transformOrigin = TransformOrigin(0.5f, 0f)
            scaleX = scale; scaleY = scale
            translationY = (bars + 10.dp).toPx() * out
          }
          .shadow((20 * out.coerceAtLeast(0f)).dp, shape)
          .clip(shape)
          .background(ground)
          .then(if (out > 0.01f) Modifier.border(1.5.dp, P.border, shape) else Modifier),
      ) {
        key(host.web) {
          AndroidView(
            factory = { host.web },
            onRelease = { host.released(it) },
            modifier = Modifier.fillMaxSize().then(if (changing) Modifier else Modifier.imePadding()).graphicsLayer { alpha = drawn },
          )
        }
        if (!changing) Box(
          Modifier.fillMaxWidth().height(bars + BAR.dp + 8.dp)
            .background(Brush.verticalGradient(0f to ground, 0.55f to ground.copy(alpha = 0.92f), 1f to ground.copy(alpha = 0f))),
        )
      }
    } else if (detail != null) {
      Making(detail, steps, host, Modifier.padding(top = bars + BAR.dp))
    } else Box(Modifier.fillMaxSize().padding(40.dp), contentAlignment = Alignment.Center) {
      val e = host.error
      if (e == null) CircularProgressIndicator(color = P.ink3)
      else Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        T(e, 16, color = P.ink2, line = 23)
        Pill("Try again", PillKind.Outline) { scope.launch { host.load(opened = true) } }
      }
    }

    if (!changing) Bar(
      host, look?.name.takeIf { !making }, bars, tools = page != null, fresh = fresh, onBack = close,
      onChange = { changing = true }, onAbout = { about = true },
      onAsk = { host.chats = ViewHost.Chats(null) },
    )

    if (!changing && page != null && !typing) Below(
      host, detail!!, steps, fresh, foot,
      onChange = { changing = true }, onDrop = { dropping = true },
    )
    AnimatedVisibility(
      changing && detail != null, Modifier.align(Alignment.BottomCenter),
      enter = slideInVertically { it }, exit = slideOutVertically { it },
    ) {
      if (detail != null) Box(Modifier.onSizeChanged { panel = it.height }) { ChangePanel(host, detail, steps, full * if (typing) 0.42f else 0.62f) { stopChanging() } }
    }
  }

  host.confirm?.let { c -> ConfirmSheet(c) }
  host.chats?.let { c -> ViewChatsSheet(host, c.start) { uri -> host.chats = null; if (uri != null) router.open(uri) } }
  if (about && detail != null) AboutSheet(host, detail, { about = false }, close)
  if (dropping) SureSheet("Drop this view?", null, "Drop", { dropping = false }) {
    scope.launch { try { store.dropView(id); close() } catch (e: Exception) { host.say(e.message ?: "It didn't work.", bad = true) } }
  }
}

/** A private view isn't shown in the phone's app switcher. */
@Composable
private fun Hidden(on: Boolean) {
  val act = LocalActivity.current
  DisposableEffect(on) {
    if (on) { if (Build.VERSION.SDK_INT >= 33) act.setRecentsScreenshotEnabled(false) else act.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    onDispose {
      if (on) { if (Build.VERSION.SDK_INT >= 33) act.setRecentsScreenshotEnabled(true) else act.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
  }
}

/** Something floating over the page. */
@Composable
private fun Modifier.floating(radius: Dp): Modifier {
  val shape = RoundedCornerShape(radius)
  return shadow(6.dp, shape, ambientColor = Color.Black.copy(alpha = 0.3f), spotColor = Color.Black.copy(alpha = 0.3f))
    .background(P.card, shape).border(0.5.dp, P.border, shape).clip(shape)
}

@Composable
private fun Tool(icon: ImageVector, label: String, onClick: () -> Unit) {
  Box(Modifier.size(44.dp).tap(onClick = onClick).semantics { role = Role.Button; contentDescription = label }, contentAlignment = Alignment.Center) {
    Icon(icon, null, tint = P.ink, modifier = Modifier.size(22.dp))
  }
}

@Composable
private fun Bar(
  host: ViewHost, name: String?, top: Dp, tools: Boolean, fresh: Boolean,
  onBack: () -> Unit, onChange: () -> Unit, onAsk: () -> Unit, onAbout: () -> Unit,
) {
  Row(Modifier.fillMaxWidth().padding(top = top).height(BAR.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Box(Modifier.floating(22.dp)) { Tool(Icons.Outlined.ChevronLeft, "Back", onBack) }
    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
      // The name; for a moment after doing something, what happened.
      AnimatedContent(host.notice, transitionSpec = { fadeIn() togetherWith fadeOut() }, contentAlignment = Alignment.Center, label = "notice") { n ->
        if (n != null) Row(
          Modifier.floating(19.dp).padding(horizontal = 14.dp, vertical = 7.dp).heightIn(min = 24.dp).semantics { liveRegion = LiveRegionMode.Polite },
          verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
          T(n.text, 14, FontWeight.Medium, color = if (n.bad) P.red else P.ink, lines = 3, line = 18, modifier = Modifier.weight(1f, fill = false))
          n.undo?.let { u -> T("Undo", 14, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { host.undo(u) }.padding(vertical = 3.dp)) }
        } else if (name != null) Column(horizontalAlignment = Alignment.CenterHorizontally) {
          T(name, 15, FontWeight.SemiBold, lines = 1)
          val old = host.oldest
          if (host.trying) T("Trying it out", 11, FontWeight.Medium, color = P.amber)
          else if (old != null) T("From ${since(old)}", 11, FontWeight.Medium, color = P.amber)
        }
      }
    }
    if (tools) Row(Modifier.floating(22.dp)) {
      if (!fresh) {
        Tool(Icons.Outlined.AutoFixHigh, "Change this view", onChange)
        Tool(Icons.Outlined.ChatBubbleOutline, "Chats about this view", onAsk)
      }
      Tool(Icons.Outlined.MoreHoriz, "About this view", onAbout)
    } else Spacer(Modifier.width(44.dp))
  }
}

private fun since(at: String) = ago(at).let { if (it.last() in "mhd" && it.first().isDigit()) "$it ago" else it }

/** What floats over the bottom of the page. */
@Composable
private fun BoxScope.Below(host: ViewHost, detail: ViewDetail, steps: List<String>, fresh: Boolean, foot: Dp, onChange: () -> Unit, onDrop: () -> Unit) {
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf(false) }
  Column(
    Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = foot + 10.dp),
    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    host.broken?.let { b ->
      Question("Something in this view went wrong.", "Ask for a fix", "Leave it") { yes ->
        host.broken = null
        if (yes) scope.launch {
          try { host.change("This went wrong: ${b.message} (${b.at}). Please fix it."); onChange() } catch (e: Exception) { host.say(e.message ?: "It didn't work.", bad = true) }
        }
      }
    }
    host.suggestion?.let { s -> Question(s.text, "Yes", "No") { host.answer(s, it) } }
    if (fresh && host.trying) Column(
      Modifier.fillMaxWidth().floating(32.dp).padding(12.dp),
      horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      T("Have a go. Nothing is sent until you keep it.", 13, FontWeight.Medium, color = P.ink3)
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.width(62.dp).height(46.dp).tap(onClick = onDrop), contentAlignment = Alignment.Center) { T("Drop", 16, color = P.ink3) }
        Box(Modifier.weight(1f).height(46.dp).background(P.select, CircleShape).tap(onClick = onChange), contentAlignment = Alignment.Center) { T("Change", 16, FontWeight.SemiBold) }
        Box(Modifier.weight(1f).height(46.dp).background(P.accent, CircleShape).tap(!busy) {
          busy = true
          scope.launch {
            try { host.settle("keep"); host.buzz("success"); host.say("Kept") } catch (e: Exception) { host.say(e.message ?: "It didn't work.", bad = true) }
            busy = false
          }
        }, contentAlignment = Alignment.Center) {
          if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = P.onAccent, strokeWidth = 2.dp) else T("Keep", 16, FontWeight.SemiBold, color = P.onAccent)
        }
      }
    } else if (detail.draft != null && !fresh) Row(
      Modifier.floating(23.dp).tap { host.tryIt(true); onChange() }.height(46.dp).padding(horizontal = 20.dp),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Box(Modifier.size(8.dp).background(P.accent, CircleShape))
      T("Your change is ready", 15, FontWeight.SemiBold)
      Icon(Icons.Outlined.ChevronRight, null, tint = P.ink3, modifier = Modifier.size(18.dp))
    } else if (detail.view.building) Row(
      Modifier.floating(19.dp).tap(onClick = onChange).height(38.dp).padding(horizontal = 16.dp),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      CircularProgressIndicator(Modifier.size(14.dp), color = P.ink3, strokeWidth = 1.5.dp)
      T(steps.lastOrNull() ?: "Changing it", 13, FontWeight.Medium, color = P.ink2, lines = 1)
    }
  }
}

/** A question with two answers, over the page. */
@Composable
private fun Question(text: String, yes: String, no: String, answer: (Boolean) -> Unit) {
  Column(Modifier.fillMaxWidth().floating(26.dp).padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    T(text, 16, line = 23)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      Pill(yes) { answer(true) }
      Pill(no, PillKind.Outline) { answer(false) }
    }
  }
}

/** While the first version is being made, or when it stopped without one. */
@Composable
private fun Making(detail: ViewDetail, steps: List<String>, host: ViewHost, modifier: Modifier) {
  val look = detail.view
  val breath by rememberInfiniteTransition(label = "breath").animateFloat(1f, 0.4f, infiniteRepeatable(tween(1300), RepeatMode.Reverse), label = "breath")
  Column(
    modifier.fillMaxSize().windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars)).padding(horizontal = 28.dp),
    verticalArrangement = Arrangement.Center,
  ) {
    Glyph(look.glyph, 60, P.accent, Modifier.graphicsLayer { alpha = if (look.building) breath else 1f })
    T(if (look.building) "Making your view" else "It needs a word from you", 28, FontWeight.SemiBold, tracking = -0.6, line = 34, modifier = Modifier.padding(top = 18.dp))
    T("“${look.name}${if (look.name.length >= 60) "…" else ""}”", 17, color = P.ink3, line = 25, modifier = Modifier.padding(top = 8.dp))
    if (look.building) {
      val shown = steps.takeLast(5)
      Column(Modifier.padding(top = 18.dp).animateContentSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        shown.forEachIndexed { i, s ->
          val last = i == shown.lastIndex
          Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.width(16.dp).height(23.dp), contentAlignment = Alignment.Center) {
              if (last) Box(Modifier.size(8.dp).graphicsLayer { alpha = breath }.background(P.accent, CircleShape))
              else Icon(Icons.Outlined.Check, null, tint = P.ink4, modifier = Modifier.size(14.dp))
            }
            T(s, 16, color = if (last) P.ink2 else P.ink4, line = 23)
          }
        }
        if (shown.isEmpty()) T("Looking at what your apps can do", 16, color = P.ink3, line = 23)
      }
      T("This takes a few minutes. You can leave: you’ll get a notification when it’s ready to try.", 15, color = P.ink4, line = 22, modifier = Modifier.padding(top = 26.dp))
    } else {
      Column(Modifier.padding(top = 12.dp, bottom = 20.dp).heightIn(max = 220.dp).verticalScroll(rememberScrollState())) {
        T(detail.said ?: look.stopped ?: "It stopped before the view was ready.", 16, color = P.ink2, line = 24)
      }
      Composer(placeholder = "Answer, or say it another way", draft = "view-${look.id}") { text, files ->
        host.change(text, files)
        host.load()
      }
    }
  }
}

/** Under the shrunken page: say what should change, watch it happen, then compare and keep. */
@Composable
private fun ChangePanel(host: ViewHost, detail: ViewDetail, steps: List<String>, most: Dp, onClose: () -> Unit) {
  val scope = rememberCoroutineScope()
  val draft = detail.draft
  val building = detail.view.building
  var again by remember(draft?.hash) { mutableStateOf(false) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  fun settle(verb: String) {
    busy = true
    error = null
    scope.launch {
      try {
        host.settle(verb)
        if (verb == "keep") host.buzz("success")
        onClose()
        host.say(if (verb == "keep") "Kept" else "Back as it was")
      } catch (e: Exception) { error = e.message }
      busy = false
    }
  }
  val shape = RoundedCornerShape(topStart = 30.dp, topEnd = 30.dp)
  Column(
    Modifier.fillMaxWidth().shadow(20.dp, shape).background(P.surface, shape)
      .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
      .heightIn(max = most).verticalScroll(rememberScrollState())
      .padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 14.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      T(
        if (building) "Changing it" else if (draft != null && !again) (if (detail.current == null) "First version" else "Your change") else "What should change?",
        20, FontWeight.SemiBold, tracking = -0.3, modifier = Modifier.weight(1f),
      )
      Box(Modifier.size(44.dp).tap(onClick = onClose).semantics { role = Role.Button; contentDescription = "Close" }, contentAlignment = Alignment.Center) {
        Box(Modifier.size(34.dp).background(P.select, CircleShape), contentAlignment = Alignment.Center) { Icon(Icons.Outlined.Close, null, tint = P.ink2, modifier = Modifier.size(18.dp)) }
      }
    }
    error?.let { Dim(it, color = P.red) }
    if (building) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CircularProgressIndicator(Modifier.size(18.dp), color = P.ink3, strokeWidth = 2.dp)
        AnimatedContent(steps.lastOrNull() ?: "Getting started", transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "step") { T(it, 16, color = P.ink2, line = 23) }
      }
      Dim("The view keeps working meanwhile. You can close this and come back.")
    } else if (draft != null && !again) {
      if (detail.current != null) Row(Modifier.fillMaxWidth().background(P.tint, RoundedCornerShape(12.dp)).padding(3.dp)) {
        for ((after, label) in listOf(false to "Before", true to "After")) {
          val on = host.trying == after
          Box(
            Modifier.weight(1f).height(36.dp).then(if (on) Modifier.shadow(1.dp, RoundedCornerShape(9.dp)).background(P.card, RoundedCornerShape(9.dp)) else Modifier)
              .tap { host.tryIt(after) }.semantics { role = Role.RadioButton; selected = on },
            contentAlignment = Alignment.Center,
          ) { T(label, 14, FontWeight.Medium, color = if (on) P.ink else P.ink3) }
        }
      }
      Column(Modifier.heightIn(max = 130.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (n in said(draft)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          Box(Modifier.padding(top = 8.dp).size(5.dp).background(P.accent, CircleShape))
          T(n, 15, color = P.ink2, line = 21)
        }
      }
      Dim("Have a go. Nothing is sent until you keep it.")
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        WideButton("Change more", quiet = true) { again = true }
        WideButton("Keep", busy = busy) { settle("keep") }
      }
      if (detail.current != null) Box(Modifier.fillMaxWidth().height(40.dp).tap(!busy) { settle("drop") }, contentAlignment = Alignment.Center) {
        T("Drop this change", 15, FontWeight.Medium, color = P.ink3)
      }
    } else {
      val p = host.pointed
      if (p != null) Row(
        Modifier.background(P.hot, CircleShape).padding(start = 13.dp, end = 4.dp).height(36.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(Icons.Outlined.TouchApp, null, tint = P.accent, modifier = Modifier.size(17.dp))
        T(p.label, 14, FontWeight.Medium, color = P.accent, lines = 1, modifier = Modifier.weight(1f, fill = false))
        Box(Modifier.size(32.dp).tap { host.repoint() }.semantics { role = Role.Button; contentDescription = "Stop pointing at ${p.label}" }, contentAlignment = Alignment.Center) {
          Icon(Icons.Outlined.Close, null, tint = P.accent, modifier = Modifier.size(15.dp))
        }
      } else if (!host.trying) Dim("Tap a part of the screen to point at it, or just say.")
      Composer(placeholder = if (p == null) "Bigger numbers, add my calendar…" else "What about it?", sendLabel = "Change", draft = "view-${host.id}") { text, files ->
        host.change(text, files)
        again = false
        host.load()
      }
    }
  }
}

/** What the agent says it did, then what the view can newly see or do (worked out by LifeOS, not the agent). */
private fun said(d: ViewPage) = (listOfNotNull(d.note?.takeIf { it.isNotBlank() }) + d.changes).ifEmpty { listOf("Ready to try.") }

/** LifeOS's own question before something that matters. The page can't draw or press this. */
@Composable
private fun ConfirmSheet(c: ViewHost.Confirm) = BottomSheet({ c.answer(false) }) {
  val s = c.sheet
  Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
    T(s.app, 14, FontWeight.Medium, color = P.ink3)
    T(s.title, 24, FontWeight.SemiBold, tracking = -0.4, line = 30)
  }
  Column {
    s.rows.forEachIndexed { i, r ->
      Row(Modifier.fillMaxWidth().then(if (i > 0) Modifier.hairline(P.rule, top = true) else Modifier).padding(vertical = 11.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        T(r.getOrElse(0) { "" }, 15, color = P.ink3, line = 22)
        androidx.compose.material3.Text(
          r.getOrElse(1) { "" }, Modifier.weight(1f), textAlign = TextAlign.End,
          style = com.example.lifeos.ui.style(16, FontWeight.Medium, P.ink),
        )
      }
    }
  }
  Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    WideButton("Not now", quiet = true) { c.answer(false) }
    WideButton(if (s.app == "Browser") "Open" else "Confirm") { c.answer(true) }
  }
}

/** What this view can see and do, what it has learned, and the way back. */
@Composable
private fun AboutSheet(host: ViewHost, detail: ViewDetail, onClose: () -> Unit, onGone: () -> Unit) {
  val store = LocalStore.current
  val scope = rememberCoroutineScope()
  var error by remember { mutableStateOf<String?>(null) }
  var deleting by remember { mutableStateOf(false) }
  fun run(act: suspend () -> Unit) = scope.launch { try { error = null; act() } catch (e: Exception) { error = e.message } }
  val v = detail.view
  if (deleting) return SureSheet("Delete ${v.name}?", GONE, "Delete", { deleting = false }) { run { store.dropView(v.id); onClose(); onGone() } }
  BottomSheet(onClose) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      Glyph(v.glyph, 24, v.color)
      T(v.name, 24, FontWeight.SemiBold, tracking = -0.4, line = 30)
    }
    T(v.job, 16, color = P.ink2, line = 23)
    error?.let { Dim(it, color = P.red) }
    host.page?.can?.let { can ->
      Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
        if (can.actions.isNotEmpty()) SectionBlock("It can do") { Abilities(can.actions) }
        if (can.reads.isNotEmpty()) SectionBlock("It can see") { Abilities(can.reads) }
        Dim("Nothing else. It has no internet of its own: LifeOS fetches these for it and does what you tap.")
      }
    }
    if (detail.prefs.isNotEmpty()) SectionBlock("It has learned") {
      Column {
        for (p in detail.prefs) Row(Modifier.fillMaxWidth().hairline(P.rule).padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
          T(p.text, 16, line = 22, modifier = Modifier.weight(1f))
          T("Forget", 14, FontWeight.SemiBold, color = P.ink3, modifier = Modifier.tap { run { host.forget(p) } }.padding(vertical = 8.dp))
        }
      }
    }
    Column {
      if (detail.canUndo && detail.draft == null) AboutRow(Icons.AutoMirrored.Outlined.Undo, "Go back to the version before") {
        run { host.settle("undo"); onClose(); host.say("Back a version") }
      }
      v.chatId?.let { c -> AboutRow(Icons.Outlined.ChatBubbleOutline, "Open its chat") { run { host.saw(c); onClose(); host.chats = ViewHost.Chats(Route.Chat(c)) } } }
      AboutRow(Icons.Outlined.DeleteOutline, "Delete this view", P.red) { deleting = true }
    }
  }
}

@Composable
private fun Abilities(all: List<ViewAbility>) = Column {
  for (a in all) Column(Modifier.fillMaxWidth().hairline(P.rule).padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
    T(a.label, 16, line = 22)
    val how = when (a.level) { "instant" -> "When you tap"; "confirm" -> "Asks you first"; "app" -> "Waits for your approval"; else -> null }
    T(listOfNotNull(a.app, how).joinToString(" · "), 14, color = P.ink4)
  }
}

@Composable
private fun AboutRow(icon: ImageVector, label: String, color: Color = P.ink, onClick: () -> Unit) {
  Row(Modifier.fillMaxWidth().height(50.dp).tap(onClick = onClick), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
    Icon(icon, null, tint = color, modifier = Modifier.size(20.dp))
    T(label, 16, color = color)
  }
}
