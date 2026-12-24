package com.example.lifeos.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PauseCircle
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.lifeos.core.ChatItem
import com.example.lifeos.core.ReadSource
import com.example.lifeos.core.Reader

/**
 * The speaker beside a reply, or in a page's or note's bar. While its words are being read it pauses and carries on.
 * [label]: words beside it, where the speaker alone wouldn't say what it reads.
 */
@Composable
fun ReadButton(source: ReadSource, size: Int = 18, label: String? = null, modifier: Modifier = Modifier) {
  val mine = Reader.source?.key == source.key
  val playing = Reader.state == Reader.State.Playing
  Row(
    modifier.height(36.dp).tap { Reader.press(source) }
      .semantics { contentDescription = if (!mine) label ?: "Read aloud" else if (playing) "Pause reading" else "Carry on reading" },
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
      if (mine && Reader.state == Reader.State.Loading) CircularProgressIndicator(Modifier.size(size.dp), color = P.accent, strokeWidth = 2.dp)
      else Icon(
        if (!mine) Icons.AutoMirrored.Outlined.VolumeUp else if (playing) Icons.Filled.PauseCircle else Icons.Filled.PlayCircle,
        null, tint = if (mine) P.accent else P.ink3, modifier = Modifier.size(if (mine) (size + 4).dp else size.dp),
      )
    }
    if (label != null) T(label, 14, FontWeight.Medium, color = if (mine) P.accent else P.ink2)
  }
}

/** What's being read, over the tabs (or under a sheet's chat) until it ends or is closed. */
@Composable
fun ReadingBar(
  /** Opens where the words are from (null: a tap on the title does nothing). */
  open: ((Uri) -> Unit)? = null,
) {
  val source = Reader.source ?: return
  val state = Reader.state
  val failed = state == Reader.State.Failed
  Box(Modifier.fillMaxWidth().height(58.dp).background(P.surface).hairline(P.rule, top = true)) {
    Box(Modifier.fillMaxWidth(Reader.at.coerceIn(0f, 1f)).height(2.dp).background(P.accent))
    Row(Modifier.fillMaxWidth().fillMaxHeight().padding(start = 12.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
      Box(Modifier.size(38.dp).background(P.accent, CircleShape).tap(state != Reader.State.Loading) { Reader.toggle() }, contentAlignment = Alignment.Center) {
        if (state == Reader.State.Loading) CircularProgressIndicator(Modifier.size(18.dp), color = P.onAccent, strokeWidth = 2.dp)
        else {
          val playing = state == Reader.State.Playing
          Icon(
            if (playing) Icons.Filled.Pause else if (failed) Icons.Outlined.Refresh else Icons.Filled.PlayArrow,
            if (playing) "Pause" else if (failed) "Try again" else "Play", tint = P.onAccent, modifier = Modifier.size(22.dp),
          )
        }
      }
      Column(
        Modifier.weight(1f).fillMaxHeight().tap(open != null && source.link != null) { source.link?.let { open?.invoke(Uri.parse(it)) } }.padding(start = 11.dp),
        verticalArrangement = Arrangement.Center,
      ) {
        T(source.title, 14, FontWeight.Medium, lines = 1)
        T(
          when {
            failed -> Reader.error
            state == Reader.State.Loading -> "Getting ready…"
            Reader.parts.size > 1 -> "Paragraph ${Reader.part + 1} of ${Reader.parts.size}"
            else -> "Reading aloud"
          },
          12, color = if (failed) P.red else P.ink3, lines = if (failed) 2 else 1,
        )
      }
      if (Reader.parts.size > 1) {
        val last = Reader.part + 1 >= Reader.parts.size
        Key(Icons.Filled.SkipPrevious, "Back a paragraph") { Reader.skip(-1) }
        Key(Icons.Filled.SkipNext, "Next paragraph", !last) { Reader.skip(1) }
      }
      val speed = Reader.speed.toString().removeSuffix(".0")
      Box(
        Modifier.width(46.dp).fillMaxHeight().tap { Reader.nextSpeed() }.semantics { contentDescription = "Speed $speed times" },
        contentAlignment = Alignment.Center,
      ) { T("$speed×", 14, FontWeight.Medium, color = P.ink2) }
      Key(Icons.Outlined.Close, "Stop reading") { Reader.close() }
    }
  }
}

@Composable
private fun Key(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) =
  Box(Modifier.width(38.dp).fillMaxHeight().alpha(if (enabled) 1f else 0.35f).tap(enabled, onClick), contentAlignment = Alignment.Center) {
    Icon(icon, label, tint = P.ink2, modifier = Modifier.size(22.dp))
  }

/**
 * The replies with a speaker: the last of each turn, once it's over, and any long one before it. The short "I'll check
 * that now" lines between steps go without.
 */
fun heard(items: List<ChatItem>, busy: Boolean): Set<String> {
  val out = mutableSetOf<String>()
  var last: String? = null
  for (it in items) {
    if (it.role == "user") { last?.let(out::add); last = null }
    if (it.role != "assistant" || it.text.isBlank()) continue
    last = it.id
    if (it.text.length >= 400) out.add(it.id)
  }
  if (!busy) last?.let(out::add)
  return out
}
