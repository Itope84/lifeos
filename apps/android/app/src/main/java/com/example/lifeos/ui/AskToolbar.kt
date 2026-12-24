package com.example.lifeos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import com.example.lifeos.core.ReadFrom
import com.example.lifeos.core.ReadSource
import com.example.lifeos.core.Reader
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.Clipboard
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalTextToolbar
import androidx.compose.ui.platform.TextToolbar
import androidx.compose.ui.platform.TextToolbarStatus
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider

/** Where "Ask in chat" sends a highlighted passage, set by screens with a chat (a page, a lesson); null: none. */
val LocalAsk = compositionLocalOf<((String) -> Unit)?> { null }

/** What the words here are part of, for "Read from here" when some are highlighted; null: nothing's read. */
val LocalRead = compositionLocalOf<ReadSource?> { null }

/** One text in a selection: its words, and where it is on the screen. */
private class Spot {
  var text = ""
  var at: LayoutCoordinates? = null
  var layout: TextLayoutResult? = null
  val top get() = at?.takeIf { it.isAttached }?.positionInRoot()?.y ?: Float.MAX_VALUE
  val left get() = at?.takeIf { it.isAttached }?.positionInRoot()?.x ?: 0f
}

private val LocalSpots = compositionLocalOf<MutableList<Spot>?> { null }

/** Reading text that knows where it is, since a selection only says what was picked and the box round it. */
@Composable
fun Words(text: AnnotatedString, modifier: Modifier = Modifier, style: TextStyle) {
  val spots = LocalSpots.current
  if (spots == null) { Text(text, modifier, style = style); return }
  val spot = remember(spots) { Spot() }
  SideEffect { spot.text = text.text }
  DisposableEffect(spots) { spots.add(spot); onDispose { spots.remove(spot) } }
  Text(text, modifier.onGloballyPositioned { spot.at = it }, style = style, onTextLayout = { spot.layout = it })
}

/** Where in all the words shown the highlight starts: the text its top is in, then the picked words from that line on. */
private fun place(spots: List<Spot>, box: Rect, picked: String): ReadFrom {
  val all = spots.filter { it.at?.isAttached == true }.sortedWith(compareBy({ it.top }, { it.left }))
  val y = box.top + 4
  val level = all.filter { it.top <= y && y <= it.top + (it.at?.size?.height ?: 0) }
  // A table's cells sit side by side: the one the box starts in. Across several rows the box starts at the first
  // column, which is the same row, and a row is read whole.
  val here = level.lastOrNull { it.left <= box.left + 4 } ?: level.firstOrNull() ?: return ReadFrom(picked)
  val layout = here.layout ?: return ReadFrom(picked)
  val line = layout.getLineForVerticalPosition(y - here.top)
  val start = layout.getLineStart(line)
  val first = picked.trim().lineSequence().first().take(80)
  val hits = generateSequence(here.text.indexOf(first, start).takeIf { it >= 0 }) { n -> here.text.indexOf(first, n + 1).takeIf { it >= 0 } }.toList()
  // On one line the box starts where the words do, which tells two of the same apart.
  val oneLine = box.height < (layout.getLineBottom(line) - layout.getLineTop(line)) * 1.5f
  val near = if (oneLine) layout.getOffsetForPosition(Offset(box.left - here.left, y - here.top)) else start
  var i = hits.minByOrNull { kotlin.math.abs(it - near) } ?: start
  while (i > 0 && here.text[i].isLetterOrDigit() && here.text[i - 1].isLetterOrDigit()) i--
  val n = all.indexOf(here)
  return ReadFrom(
    (listOf(here.text.substring(i)) + all.drop(n + 1).map { it.text }).joinToString("\n").take(4000),
    (all.take(n).map { it.text } + here.text.substring(0, i)).joinToString("\n").takeLast(600),
  )
}

/** The highlight menu the selection asks for: where, and what Copy and Select all do. */
private class AskToolbar : TextToolbar {
  var rect by mutableStateOf<Rect?>(null)
  var copy: (() -> Unit)? = null
  var selectAll: (() -> Unit)? = null
  override var status by mutableStateOf(TextToolbarStatus.Hidden)
    private set

  override fun showMenu(
    rect: Rect,
    onCopyRequested: (() -> Unit)?,
    onPasteRequested: (() -> Unit)?,
    onCutRequested: (() -> Unit)?,
    onSelectAllRequested: (() -> Unit)?,
  ) {
    this.rect = rect
    copy = onCopyRequested
    selectAll = onSelectAllRequested
    status = TextToolbarStatus.Shown
  }

  override fun hide() {
    rect = null
    status = TextToolbarStatus.Hidden
  }
}

/** The phone's clipboard, except that a copy made for our own menu is caught here instead of landing on it. */
private class CatchingClipboard(val real: Clipboard) : Clipboard {
  var catch: ((String) -> Unit)? = null
  override suspend fun getClipEntry(): ClipEntry? = real.getClipEntry()
  override suspend fun setClipEntry(clipEntry: ClipEntry?) {
    val c = catch
    if (c == null) { real.setClipEntry(clipEntry); return }
    catch = null
    val text = clipEntry?.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString().orEmpty()
    if (text.isNotBlank()) c(text)
  }
  override val nativeClipboard get() = real.nativeClipboard
}

/**
 * Highlight › Ask in chat and Read from here on Android, as on the iPhone and the web. Compose's text can't add items to the system's
 * selection menu, so where there's a chat to ask in or something to read, the selection gets our own menu: Copy,
 * Ask in chat, Read from here, Select all. The selected text comes from the selection's own copy, caught before it reaches the clipboard.
 */
@Composable
fun AskSelection(content: @Composable () -> Unit) {
  val ask = LocalAsk.current
  val source = LocalRead.current
  if (ask == null && source == null) { content(); return }
  val spots = remember { mutableListOf<Spot>() }
  val bar = remember { AskToolbar() }
  val real = LocalClipboard.current
  val clip = remember(real) { CatchingClipboard(real) }
  CompositionLocalProvider(LocalTextToolbar provides bar, LocalClipboard provides clip, LocalSpots provides spots) { content() }
  val r = bar.rect ?: return
  Popup(popupPositionProvider = Above(r), onDismissRequest = { bar.hide() }) {
    Row(
      Modifier.background(P.surface, RoundedCornerShape(10.dp)).border(1.dp, P.rule, RoundedCornerShape(10.dp)).padding(horizontal = 4.dp),
    ) {
      bar.copy?.let { copy -> Item("Copy") { copy(); bar.hide() } }
      if (ask != null) bar.copy?.let { copy ->
        Item("Ask in chat") {
          clip.catch = { text -> ask(text) }
          copy()
          bar.hide()
        }
      }
      if (source != null) bar.copy?.let { copy ->
        Item("Read from here") {
          clip.catch = { text -> Reader.read(source.copy(from = place(spots, r, text))) }
          copy()
          bar.hide()
        }
      }
      bar.selectAll?.let { all -> Item("Select all") { all() } }
    }
  }
}

@Composable
private fun Item(label: String, onClick: () -> Unit) =
  T(label, 15, FontWeight.Medium, color = P.ink, modifier = Modifier.tap(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp))

/** Just above the selection (below it when there's no room), centred and kept on screen. */
private class Above(val r: Rect) : PopupPositionProvider {
  override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
    val gap = 16
    val x = (r.center.x - popupContentSize.width / 2f).toInt().coerceIn(8, (windowSize.width - popupContentSize.width - 8).coerceAtLeast(8))
    val up = r.top.toInt() - popupContentSize.height - gap
    val y = if (up > 0) up else (r.bottom.toInt() + gap).coerceAtMost(windowSize.height - popupContentSize.height)
    return IntOffset(x, y)
  }
}
