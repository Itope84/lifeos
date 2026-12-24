package com.example.lifeos.screens

import android.graphics.Bitmap
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.example.lifeos.R
import com.example.lifeos.core.ViewCache
import com.example.lifeos.core.ViewLook
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.SectionBlock
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.tap

private val PHOSPHOR = FontFamily(Font(R.font.phosphor_fill))
internal const val GONE = "The screen and what it remembers go. Your apps and their data stay as they are."

internal val ViewLook.color: Color
  get() = try { Color(android.graphics.Color.parseColor(tint)) } catch (_: Exception) { Color(0xFF8F8D88) }

/** An icon by its character in the Phosphor font, the set views draw from. */
@Composable
internal fun Glyph(glyph: Int, size: Int, color: Color, modifier: Modifier = Modifier) {
  // Sized like a picture, not like text: the phone's font size leaves it alone.
  val sp = with(LocalDensity.current) { size.dp.toSp() }
  Text(String(Character.toChars(glyph)), modifier.clearAndSetSemantics {}, style = TextStyle(fontFamily = PHOSPHOR, fontSize = sp, lineHeight = sp, color = color))
}

/** The one thing to press on a sheet. */
@Composable
internal fun RowScope.WideButton(label: String, quiet: Boolean = false, busy: Boolean = false, onClick: () -> Unit) {
  Box(
    Modifier.weight(1f).height(52.dp).clip(RoundedCornerShape(16.dp)).background(if (quiet) P.select else P.accent).tap(!busy, onClick),
    contentAlignment = Alignment.Center,
  ) {
    val ink = if (quiet) P.ink else P.onAccent
    if (busy) CircularProgressIndicator(Modifier.size(22.dp), color = ink, strokeWidth = 2.dp)
    else T(label, 17, FontWeight.SemiBold, color = ink, lines = 1)
  }
}

/** A sheet from the bottom, as tall as what's in it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BottomSheet(onClose: () -> Unit, flush: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
  ModalBottomSheet(
    onDismissRequest = onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = P.surface, dragHandle = null, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
  ) {
    Column(
      Modifier.verticalScroll(rememberScrollState()).then(if (flush) Modifier else Modifier.padding(start = 22.dp, end = 22.dp, top = 28.dp, bottom = 14.dp)).imePadding(),
      verticalArrangement = Arrangement.spacedBy(if (flush) 0.dp else 14.dp),
      content = content,
    )
  }
}

/** Yes or no to something that can't be taken back. */
@Composable
internal fun SureSheet(title: String, about: String?, yes: String, onClose: () -> Unit, onYes: () -> Unit) = BottomSheet(onClose) {
  T(title, 24, FontWeight.SemiBold, tracking = -0.4, line = 30)
  if (about != null) T(about, 16, color = P.ink2, line = 23)
  Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    WideButton("Cancel", quiet = true, onClick = onClose)
    WideButton(yes) { onClose(); onYes() }
  }
}

/**
 * Views: small live screens, each for one job (ViewsView.swift). Ask for one at the top; the ones made sit below as
 * pictures of themselves, then a few that come ready.
 */
@Composable
fun ViewsScreen() {
  val store = LocalStore.current
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  var preview by remember { mutableStateOf<ViewLook?>(null) }
  var menu by remember { mutableStateOf<ViewLook?>(null) }
  var removing by remember { mutableStateOf<ViewLook?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  PanelChat(null)
  LaunchedEffect(Unit) { store.refreshViews() }
  val gallery = store.gallery
  Screen(bar = { TopBar("Views") }) {
    item {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Composer(placeholder = "What do you want a screen for?", sendLabel = "Make", draft = "views") { text, files ->
          error = null
          router.view = store.makeView(text, files).id
        }
        error?.let { Dim(it, color = P.red) }
      }
    }
    if (!gallery?.views.isNullOrEmpty()) item {
      Tiles(gallery!!.views) { v ->
        ViewTile(v, step = store.viewSteps[v.id]?.lastOrNull() ?: v.step, onMenu = { menu = v }) { router.view = v.id }
      }
    }
    if (!gallery?.starters.isNullOrEmpty()) item {
      SectionBlock("Ready to add") { Tiles(gallery!!.starters) { v -> ViewTile(v, starter = true) { preview = v } } }
    }
    if (gallery == null) item {
      Box(Modifier.fillMaxWidth().padding(top = 40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = P.ink3) }
    }
  }
  menu?.let { v ->
    BottomSheet({ menu = null }) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Glyph(v.glyph, 24, v.color)
        T(v.name, 24, FontWeight.SemiBold, tracking = -0.4, lines = 2)
      }
      T(v.job, 16, color = P.ink2, line = 23)
      Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        WideButton("Delete", quiet = true) { menu = null; removing = v }
        WideButton("Open") { menu = null; router.view = v.id }
      }
    }
  }
  removing?.let { v ->
    SureSheet("Delete ${v.name}?", GONE, "Delete", { removing = null }) {
      scope.launch { try { error = null; store.dropView(v.id) } catch (e: Exception) { error = e.message } }
    }
  }
  preview?.let { v -> StarterSheet(v, { preview = null }) { id -> preview = null; router.view = id } }
}

/** Two across. */
@Composable
private fun Tiles(all: List<ViewLook>, tile: @Composable RowScope.(ViewLook) -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    for (pair in all.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
      for (v in pair) tile(v)
      if (pair.size == 1) Spacer(Modifier.weight(1f))
    }
  }
}

/** A view in the gallery: its name, with a picture of the screen itself coming up from below. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RowScope.ViewTile(look: ViewLook, step: String? = null, starter: Boolean = false, onMenu: (() -> Unit)? = null, onOpen: () -> Unit) {
  val ctx = LocalContext.current
  val store = LocalStore.current
  val haptics = LocalHapticFeedback.current
  val dark = P.dark
  val touch = remember { MutableInteractionSource() }
  val pressed by touch.collectIsPressedAsState()
  var picture by remember(look.id) { mutableStateOf<Bitmap?>(null) }
  LaunchedEffect(look.id, dark, store.viewPictures, look.version) {
    val made = look.starter
    picture = when {
      starter -> ViewCache.starter(ctx, look.id, dark)
      // One added from the ready ones shows theirs until it's been opened.
      else -> withContext(Dispatchers.IO) { ViewCache.picture(ctx, look.id, dark) }
        ?: if (made != null && look.version == 1) ViewCache.starter(ctx, made, dark) else null
    }
  }
  val making = look.building && look.version == 0
  Column(
    Modifier.weight(1f).height(208.dp)
      .graphicsLayer { val s = if (pressed) 0.97f else 1f; scaleX = s; scaleY = s }
      .clip(RoundedCornerShape(22.dp))
      .background(lerp(look.color, P.card, if (dark) 0.84f else 0.87f))
      .combinedClickable(touch, null, onClick = onOpen, onLongClick = onMenu?.let { { haptics.performHapticFeedback(HapticFeedbackType.LongPress); it() } })
      .clearAndSetSemantics {
        contentDescription = look.name
        role = Role.Button
        stateDescription = if (look.building) "Being made. ${step ?: ""}" else if (look.ready) "New version ready" else look.job
        onClick { onOpen(); true }
        if (onMenu != null) customActions = listOf(CustomAccessibilityAction("More") { onMenu(); true })
      },
  ) {
    Row(Modifier.height(46.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
      Glyph(look.glyph, 17, look.color)
      T(look.name, 15, FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f))
      if (look.isNew || look.ready) Box(Modifier.size(8.dp).background(P.accent, CircleShape))
    }
    val img = picture
    if (making) Column(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
      CircularProgressIndicator(Modifier.size(18.dp), color = P.ink3, strokeWidth = 2.dp)
      AnimatedContent(step ?: "Getting started", transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "step") { T(it, 14, color = P.ink3, lines = 3, line = 19) }
    } else if (img != null) {
      val shape = RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp)
      Box(Modifier.fillMaxSize().padding(horizontal = 12.dp).clip(shape).border(0.5.dp, P.border, shape)) {
        // Before Android 12 there's no blur: what's private isn't drawn at all.
        if (look.hidden && !starter && android.os.Build.VERSION.SDK_INT < 31) Glyph(look.glyph, 64, look.color.copy(alpha = 0.28f), Modifier.align(Alignment.Center))
        else Image(img.asImageBitmap(), null, Modifier.fillMaxSize().then(if (look.hidden && !starter) Modifier.blur(9.dp) else Modifier), Alignment.TopCenter, ContentScale.Crop)
      }
    } else Box(Modifier.fillMaxSize().clipToBounds()) {
      Glyph(look.glyph, 120, look.color.copy(alpha = 0.28f), Modifier.align(Alignment.BottomEnd).offset(18.dp, 20.dp))
    }
  }
}

/** One that's ready: what it's for, how it looks, and what it needs. */
@Composable
private fun StarterSheet(look: ViewLook, onClose: () -> Unit, onAdded: (String) -> Unit) {
  val ctx = LocalContext.current
  val store = LocalStore.current
  val scope = rememberCoroutineScope()
  val dark = P.dark
  var picture by remember { mutableStateOf<Bitmap?>(null) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(look.id, dark) { picture = ViewCache.starter(ctx, look.id, dark) }
  BottomSheet(onClose, flush = true) {
    Box(Modifier.fillMaxWidth().height(336.dp).clipToBounds().background(lerp(look.color, P.surface, if (dark) 0.8f else 0.82f)), contentAlignment = Alignment.BottomCenter) {
      val shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)
      picture?.let { Image(it.asImageBitmap(), null, Modifier.width(262.dp).height(300.dp).shadow(14.dp, shape).clip(shape), Alignment.TopCenter, ContentScale.Crop) }
    }
    Column(Modifier.padding(start = 22.dp, end = 22.dp, top = 20.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Glyph(look.glyph, 24, look.color)
        T(look.name, 24, FontWeight.SemiBold, tracking = -0.4)
      }
      T(look.job, 16, color = P.ink2, line = 23)
      if (look.needs.isEmpty()) Dim("The picture uses made-up data. Yours will show your own.")
      else {
        val apps = if (look.needs.size == 1) look.needs[0] else "${look.needs.dropLast(1).joinToString()} and ${look.needs.last()}"
        Dim("Connect $apps in Settings first, or parts of it will be empty.", color = P.amber)
      }
      error?.let { Dim(it, color = P.red) }
      Row(Modifier.padding(top = 12.dp)) {
        WideButton("Add", busy = busy) {
          busy = true
          error = null
          scope.launch {
            try { onAdded(store.addStarter(look.id).id) } catch (e: Exception) { error = e.message }
            busy = false
          }
        }
      }
    }
  }
}
