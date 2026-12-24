package com.example.lifeos.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.launch
import com.example.lifeos.core.DictatedText
import com.example.lifeos.core.Dictation
import com.example.lifeos.core.Net
import com.example.lifeos.core.TidyIn
import com.example.lifeos.core.Drafts
import com.example.lifeos.core.addQuote
import com.example.lifeos.core.Pending
import com.example.lifeos.core.Uploads
import com.example.lifeos.ui.P
import com.example.lifeos.ui.T
import com.example.lifeos.ui.style
import com.example.lifeos.ui.tap

/** Something the composer can do with what was typed, beside Send (Add task, Learn, New chat). */
data class ComposerAction(val label: String, val icon: ImageVector, val run: suspend (String) -> Unit)

/** The writing box, as on the web: a rounded card with the text, then attach, mic, actions and the send pill. */
@Composable
fun Composer(
  placeholder: String = "Message",
  sendLabel: String = "Send",
  attach: Boolean = true,
  big: Boolean = false,
  actions: List<ComposerAction> = emptyList(),
  busy: Boolean = false,
  onStop: (() -> Unit)? = null,
  /** Keeps what's typed on this phone under this name until it's sent (null: not kept). */
  draft: String? = null,
  /** A passage to ask about ("Ask in chat"): added to the box as a quote, not sent. */
  quote: String? = null,
  onQuoteUsed: () -> Unit = {},
  /** The chat being written in, so tidying dictation knows the context. */
  chatId: String? = null,
  onSend: suspend (String, List<String>) -> Unit,
) {
  val ctx = LocalContext.current
  val scope = rememberCoroutineScope()
  val focusManager = LocalFocusManager.current
  var text by remember(draft) { mutableStateOf(Drafts.get(ctx, draft)) }
  val pending = remember { mutableStateListOf<Pending>() }
  var sending by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  val dictation = remember { Dictation(ctx) }
  var before by remember { mutableStateOf("") }
  val focus = remember { FocusRequester() }
  LaunchedEffect(draft, text) { Drafts.put(ctx, draft, text) }
  LaunchedEffect(quote) {
    if (quote == null) return@LaunchedEffect
    text = addQuote(text, quote)
    onQuoteUsed()
    try { focus.requestFocus() } catch (_: Exception) {}
  }

  val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
    for (u in uris) Uploads.read(ctx, u)?.let { pending.add(it) } ?: run { error = "Couldn't read a file." }
  }
  val mic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
    if (ok) { before = if (text.isEmpty()) "" else "$text "; dictation.start() } else error = "Allow the microphone for LifeOS."
  }
  LaunchedEffect(dictation.text) { if (dictation.listening || dictation.text.isNotEmpty()) text = before + dictation.text }
  // Tidying: the helper model's version replaces what was said (only if the box wasn't changed meanwhile); Undo
  // brings back the exact words while the tidied text is untouched.
  val store = LocalStore.current
  var tidying by remember { mutableStateOf(false) }
  var undo by remember { mutableStateOf<Pair<String, String>?>(null) }
  suspend fun tidy(head: String, words: String) {
    if (words.isBlank()) return
    tidying = true
    try {
      val out = Net.call<TidyIn, DictatedText>("POST", "/api/dictation/tidy", TidyIn(words, chatId)).text
      if (text == head + words && out != words) {
        undo = (head + words) to (head + out)
        text = head + out
      }
    } catch (e: Exception) {
      error = "Couldn't tidy: ${e.message}"
    }
    tidying = false
  }
  LaunchedEffect(dictation.done) {
    if (dictation.done > 0 && store.dictationTidy) tidy(before, dictation.text)
  }

  val canSend = text.isNotBlank() || pending.isNotEmpty()
  fun run(handler: suspend (String, List<String>) -> Unit) {
    if (!canSend || sending) return
    dictation.stop()
    sending = true
    error = null
    val words = text.trim()
    val files = pending.toList()
    scope.launch {
      try {
        val ids = files.map { Uploads.upload(it).id }
        handler(words, ids)
        // The box may already be gone from the screen (a chat opened in its place), so its draft is dropped here too.
        Drafts.put(ctx, draft, "")
        text = ""
        pending.clear()
        focusManager.clearFocus()
      } catch (e: Exception) {
        error = e.message
      }
      sending = false
    }
  }

  val shape = RoundedCornerShape(22.dp)
  Column(
    Modifier.fillMaxWidth().background(P.card, shape).border(1.dp, P.border, shape).tap { try { focus.requestFocus() } catch (_: Exception) {} }
      .padding(start = 18.dp, end = 12.dp, top = 14.dp, bottom = 8.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    if (pending.isNotEmpty()) {
      Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (p in pending) {
          Row(
            Modifier.border(1.dp, P.rule, RoundedCornerShape(12.dp)).padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Icon(if (p.mime.startsWith("image/")) Icons.Outlined.Image else Icons.Outlined.Description, null, tint = P.ink3, modifier = Modifier.size(18.dp))
            Column(Modifier.widthIn(max = 140.dp)) {
              T(p.name, 13, color = P.ink2, lines = 1)
              T(Uploads.size(p.data.size), 11, color = P.ink4)
            }
            Icon(Icons.Outlined.Close, "Remove ${p.name}", tint = P.ink4, modifier = Modifier.size(16.dp).tap { pending.remove(p) })
          }
        }
      }
    }
    Box {
      if (text.isEmpty()) T(placeholder, if (big) 17 else 16, color = P.ink4)
      BasicTextField(
        text, { text = it },
        Modifier.fillMaxWidth().heightIn(min = 44.dp).focusRequester(focus),
        textStyle = style(if (big) 17 else 16, FontWeight.Normal, P.ink, line = androidx.compose.ui.unit.TextUnit(24f, androidx.compose.ui.unit.TextUnitType.Sp)),
        cursorBrush = SolidColor(P.accent),
        maxLines = 8,
      )
    }
    (error ?: dictation.error)?.let { T(it, 13, color = P.red) }
    val u = undo
    when {
      dictation.finishing -> T("Finishing…", 13, color = P.ink4)
      tidying -> T("Tidying…", 13, color = P.ink4)
      u != null && text == u.second -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        T("Tidied", 13, color = P.ink4)
        T("Undo", 13, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { text = u.first; undo = null })
      }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
      if (attach) RoundIcon(Icons.Outlined.AttachFile, "Attach files") { pick.launch("*/*") }
      RoundIcon(Icons.Outlined.Mic, if (dictation.listening) "Stop dictating" else "Dictate", on = dictation.listening) {
        undo = null
        if (dictation.listening) dictation.stop()
        else if (dictation.finishing) Unit
        else if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
          before = if (text.isEmpty()) "" else "$text "
          dictation.start()
        } else mic.launch(Manifest.permission.RECORD_AUDIO)
      }
      // With tidying off in Settings: tidy the whole box on request.
      if (!store.dictationTidy && text.isNotBlank() && !tidying && !dictation.listening) {
        RoundIcon(Icons.Outlined.AutoFixHigh, "Tidy") { scope.launch { tidy("", text) } }
      }
      Spacer(Modifier.weight(1f))
      for (a in actions) {
        Icon(
          a.icon, a.label, tint = if (canSend) P.ink2 else P.ink4,
          modifier = Modifier.padding(horizontal = 8.dp).size(22.dp).tap(canSend && !sending) { run { t, _ -> a.run(t) } },
        )
      }
      if (busy && onStop != null) {
        Row(
          Modifier.background(P.select, CircleShape).tap(onClick = onStop).padding(vertical = 9.dp, horizontal = 16.dp),
          verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Icon(Icons.Outlined.Stop, null, tint = P.ink, modifier = Modifier.size(14.dp))
          T("Stop", 15, FontWeight.SemiBold)
        }
      }
      Row(
        Modifier.padding(start = 4.dp).background(P.accent.copy(alpha = if (canSend) 1f else 0.55f), CircleShape)
          .tap(canSend && !sending) { run(onSend) }.padding(vertical = 9.dp, horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        if (sending) CircularProgressIndicator(Modifier.size(14.dp), color = P.onAccent, strokeWidth = 2.dp)
        else Icon(Icons.Outlined.ArrowUpward, null, tint = P.onAccent, modifier = Modifier.size(16.dp))
        T(sendLabel, 15, FontWeight.SemiBold, color = P.onAccent)
      }
    }
  }
}

@Composable
private fun RoundIcon(icon: ImageVector, label: String, on: Boolean = false, onClick: () -> Unit) {
  Box(
    Modifier.size(36.dp).background(if (on) P.accent else Color.Transparent, CircleShape).tap(onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    Icon(icon, label, tint = if (on) P.onAccent else P.ink3, modifier = Modifier.size(20.dp))
  }
}
