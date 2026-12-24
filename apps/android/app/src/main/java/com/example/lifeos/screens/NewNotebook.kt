package com.example.lifeos.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.People
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.P
import com.example.lifeos.ui.T
import com.example.lifeos.ui.style
import com.example.lifeos.ui.tap

/** Who a notebook is for. */
enum class Whose(val icon: ImageVector, val about: String) {
  Mine(Icons.Outlined.Book, "Agents can read it and add to it."),
  Private(Icons.Outlined.Lock, "Only you. Encrypted, so the AI can’t read it."),
  Shared(Icons.Outlined.People, "The household, and agents."),
}

@Serializable internal data class NewNote(val title: String, val private: Boolean? = null, val shared: Boolean? = null, val within: String? = null)
@Serializable internal data class NotePlace(val id: String, val scope: String, val slug: String)

/** What an unnamed note is called: "Note, 23 Dec". */
internal fun unnamedNote() = "Note, ${LocalDate.now().format(DateTimeFormatter.ofPattern("d MMM", Locale.UK))}"

/**
 * A new notebook: its name and who it's for, then straight to writing. Who it's for is asked before there's anything in
 * it, so a private one is never kept readable, not even for a moment.
 */
@Composable
internal fun NewNotebook(first: Whose, onClose: () -> Unit) = BottomSheet(onClose) {
  val router = LocalRouter.current
  val co = rememberCoroutineScope()
  var whose by remember { mutableStateOf(first) }
  var title by remember { mutableStateOf("") }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  val focus = remember { FocusRequester() }
  LaunchedEffect(Unit) { delay(200); try { focus.requestFocus() } catch (_: Exception) {} }
  fun create() {
    if (busy) return
    busy = true
    error = null
    co.launch {
      try {
        val n: NotePlace = Net.call("POST", "/api/notebooks", NewNote(
          title.trim().ifEmpty { unnamedNote() },
          private = true.takeIf { whose == Whose.Private }, shared = true.takeIf { whose == Whose.Shared },
        ))
        router.writing = n.id
        onClose()
        router.push(Route.Note(n.scope, n.slug))
      } catch (e: Exception) { error = e.message }
      busy = false
    }
  }
  T("New notebook", 24, FontWeight.SemiBold, tracking = -0.4, line = 30)
  BasicTextField(
    title, { title = it },
    Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "Name" },
    textStyle = style(17, FontWeight.Normal, P.ink), cursorBrush = SolidColor(P.accent), singleLine = true,
    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
    keyboardActions = KeyboardActions(onDone = { create() }),
    decorationBox = { field ->
      Box(Modifier.fillMaxWidth().height(50.dp).border(1.dp, P.border, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) {
        if (title.isEmpty()) T(unnamedNote(), 17, color = P.ink4)
        field()
      }
    },
  )
  Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    for (w in Whose.entries) Row(
      Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (whose == w) P.select else Color.Transparent)
        .tap { whose = w; error = null }
        .semantics(mergeDescendants = true) { role = Role.RadioButton; selected = whose == w }
        .padding(horizontal = 12.dp, vertical = 10.dp),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
      Icon(w.icon, null, tint = if (whose == w) P.ink else P.ink3, modifier = Modifier.size(22.dp))
      Column(Modifier.weight(1f)) {
        T(w.name, 16)
        T(w.about, 13, color = P.ink4, line = 18)
      }
      if (whose == w) Icon(Icons.Outlined.Check, null, tint = P.accent, modifier = Modifier.size(20.dp))
    }
  }
  error?.let { Dim(it, P.red) }
  Row { WideButton("Create", busy = busy) { create() } }
}
