package com.example.lifeos.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import com.example.lifeos.core.Net
import com.example.lifeos.core.NetError
import com.example.lifeos.core.NoteBrief
import com.example.lifeos.core.Route
import com.example.lifeos.core.Router
import com.example.lifeos.core.Uploads
import com.example.lifeos.ui.BarIcon
import com.example.lifeos.ui.BarLink
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.ListRow
import com.example.lifeos.ui.LocalPageEdit
import com.example.lifeos.ui.LocalRead
import com.example.lifeos.ui.LocalRichHome
import com.example.lifeos.ui.Markdown
import com.example.lifeos.ui.P
import com.example.lifeos.ui.ReadButton
import com.example.lifeos.core.ReadSource
import com.example.lifeos.ui.PageEditor
import com.example.lifeos.ui.SectionEditor
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.style
import com.example.lifeos.ui.tap

@Serializable private data class Note(val text: String)
@Serializable private data class NoteRead(val text: String, val notes: List<NoteBrief> = emptyList(), val parent: NoteBrief? = null)

/** Saves that must finish even when the screen goes (leaving the whole-note editor). */
private val saves = CoroutineScope(SupervisorJob() + Dispatchers.IO)

private enum class Mode { Read, Sections, Text }
private enum class Asking { Private, Open, Delete }
@Serializable private data class On(val on: Boolean)

/** A note's name (its "# " first line) and the rest, edited apart and kept together. */
internal object NoteText {
  fun split(text: String): Pair<String, String> {
    val t = text.trimStart()
    if (!t.startsWith("# ")) return "" to text
    val line = t.substringBefore('\n')
    return line.drop(2).trim() to t.drop(line.length).trimStart('\n', '\r')
  }
  fun join(name: String, body: String) = if (name.isBlank()) body else "# ${name.trim()}\n\n$body"
  /** Has sections to edit one at a time. */
  fun hasSections(text: String) = Regex("^## ", RegexOption.MULTILINE).containsMatchIn(text)
}

/**
 * A note, working like a chat's page: drawn as markdown with its pictures (files beside it), checklists to tick and
 * inputs to fill in. Edit opens it as text (its name, then the rest), saved a moment after you stop typing; a note with
 * sections shows a pencil by each heading first, to rewrite just that one. The menu attaches files, starts a note inside
 * it, and makes a notebook private or open to agents again.
 */
@Composable
fun NoteScreen(scope: String, slug: String) {
  val router = LocalRouter.current
  val store = LocalStore.current
  val co = rememberCoroutineScope()
  var text by remember { mutableStateOf<String?>(null) }
  var name by remember { mutableStateOf("") }
  // A TextFieldValue, so opening it can put the cursor at the end.
  var words by remember { mutableStateOf(TextFieldValue("")) }
  // The text as it was last saved, put together the way the editor does.
  var saved by remember { mutableStateOf("") }
  val draft = NoteText.join(name, words.text)
  var mode by remember { mutableStateOf(Mode.Read) }
  var state by remember { mutableStateOf("Saved") }
  var error by remember { mutableStateOf<String?>(null) }
  var reloads by remember { mutableIntStateOf(0) }
  var section by remember { mutableStateOf<Pair<String, Int>?>(null) }
  // What it's doing that takes a moment ("Adding plan.pdf…"); the text waits meanwhile.
  var busy by remember { mutableStateOf<String?>(null) }
  var asking by remember { mutableStateOf<Asking?>(null) }
  var menu by remember { mutableStateOf(false) }
  val focus = remember { FocusRequester() }
  val ctx = LocalContext.current
  // What's in this notebook, or the notebook this is in.
  var notes by remember { mutableStateOf<List<NoteBrief>>(emptyList()) }
  var parent by remember { mutableStateOf<NoteBrief?>(null) }
  var allNotes by remember { mutableStateOf(false) }
  val note = "$scope/$slug"
  // Where its live blocks and files are: the notebook's folder.
  val home = "note~$scope~${slug.substringBefore('~')}"
  val isPrivate = scope == "private"
  val inside = slug.contains('~')
  /** The note to read aloud. */
  fun source(t: String) =
    ReadSource("note:$note", NoteText.split(t).first.ifBlank { if (inside) "Note" else "Notebook" }, t, "lifeos://note/$note", isPrivate = isPrivate)
  // No agent beside a private note: it couldn't read it.
  PanelChat(if (isPrivate) null else "home")
  fun write() {
    val (n, b) = NoteText.split(text ?: "")
    name = n
    words = TextFieldValue(b, TextRange(b.length))
    saved = NoteText.join(n, b)
    state = "Saved"
    mode = Mode.Text
  }
  LaunchedEffect(scope, slug, reloads, store.notebooksVersion) {
    // The whole-note editor keeps what you're typing; others' changes show when you're done.
    if (mode == Mode.Text) return@LaunchedEffect
    try {
      val n = Net.get<NoteRead>("/api/notebooks/$note")
      text = n.text; notes = n.notes; parent = n.parent
      if (router.writing == note) { router.writing = null; write() }
    } catch (e: CancellationException) { throw e } catch (e: Exception) {
      // A view's notebook is there to open before anything is in it.
      if (router.overView != null && text == null && (e as? NetError)?.status == 404) text = "" else error = e.message
    }
  }
  suspend fun save(t: String): Boolean {
    state = "Saving…"
    return try {
      Net.fire("PUT", "/api/notebooks/$note", Note(t))
      text = t; saved = t; state = "Saved"
      true
    } catch (e: CancellationException) { throw e } catch (e: Exception) { state = "Not saved yet"; error = e.message; false }
  }
  // Autosave: 800 ms after the last keystroke.
  LaunchedEffect(draft, mode) {
    if (mode != Mode.Text || draft == saved) return@LaunchedEffect
    state = "Not saved yet"
    delay(800)
    save(draft)
  }
  val pending = rememberUpdatedState(if (mode == Mode.Text && draft != saved) draft else null)
  // Leaving by any way keeps the last words typed.
  DisposableEffect(note) {
    onDispose { pending.value?.let { t -> saves.launch { try { Net.fire("PUT", "/api/notebooks/$note", Note(t)) } catch (_: Exception) {} } } }
  }
  fun done() = co.launch {
    // Not saved: the words stay on the screen, with why above them.
    if (pending.value?.let { save(it) } == false) return@launch
    mode = Mode.Read
    reloads++
  }
  /** Runs something that takes a moment, saying what. */
  fun run(what: String, go: suspend () -> Unit) {
    if (busy != null) return
    busy = what
    error = null
    co.launch {
      try { go() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message }
      busy = null
    }
  }
  /** Each file is read, sent and let go before the next. */
  fun attach(uris: List<Uri>) {
    if (uris.isEmpty()) return
    run("Adding…") {
      if (pending.value?.let { save(it) } == false) throw NetError(0, "The note couldn’t be saved first.")
      try {
        for (u in uris) {
          val f = withContext(Dispatchers.IO) { Uploads.forNote(ctx, u) }
          busy = "Adding ${f.name}…"
          text = Uploads.attach(note, f)
          // Drawn, so what was added is there to see; in the text it's only its path.
          mode = Mode.Read
        }
      } finally { reloads++ }
    }
  }
  val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { attach(it) }
  val files = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { attach(it) }
  val pickPhotos = { menu = false; photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }
  val pickFiles = { menu = false; files.launch("*/*") }
  fun setPrivate(on: Boolean) = run(if (on) "Making it private…" else "Opening it to agents…") {
    val n: NotePlace = Net.call("POST", "/api/notebooks/$note/private", On(on))
    // The same screen at its new address.
    router.back()
    router.push(Route.Note(n.scope, n.slug))
  }

  Column(Modifier.fillMaxSize().background(P.canvas)) {
    TopBar(if (inside) "Note" else "Notebook", if (isPrivate) "Private" else if (scope == "shared") "Shared" else null, onBack = { router.back() }) {
      if (mode == Mode.Text) {
        T(state, 12, color = P.ink3, modifier = Modifier.padding(end = 14.dp))
        Box {
          BarIcon(Icons.Outlined.AttachFile, "Attach photos or files") { if (busy == null) menu = true }
          DropdownMenu(menu, { menu = false }, containerColor = P.surface) {
            Item(Icons.Outlined.Image, "Attach photos", onClick = pickPhotos)
            Item(Icons.Outlined.AttachFile, "Attach files", onClick = pickFiles)
          }
        }
        Spacer(Modifier.width(16.dp))
      }
      if (mode == Mode.Read) {
        text?.takeIf { NoteText.split(it).second.isNotBlank() }?.let {
          ReadButton(source(it), 22)
          Spacer(Modifier.width(8.dp))
        }
        BarLink("Edit", text != null && busy == null) { if (NoteText.hasSections(text ?: "")) mode = Mode.Sections else write() }
        Spacer(Modifier.width(16.dp))
        Box {
          BarIcon(Icons.Outlined.MoreHoriz, "More") { if (text != null && busy == null) menu = true }
          DropdownMenu(menu, { menu = false }, containerColor = P.surface) {
            Item(Icons.Outlined.Image, "Attach photos", onClick = pickPhotos)
            Item(Icons.Outlined.AttachFile, "Attach files", onClick = pickFiles)
            if (!inside) Item(Icons.Outlined.Add, "Add a note inside") {
              menu = false
              run("Starting a note…") {
                val n: NotePlace = Net.call("POST", "/api/notebooks", NewNote(unnamedNote(), within = note))
                router.writing = n.id
                router.push(Route.Note(n.scope, n.slug))
              }
            }
            if (scope == "mine" && !inside && slug != "inbox") Item(Icons.Outlined.Lock, "Make private") { menu = false; asking = Asking.Private }
            if (isPrivate && !inside) Item(Icons.Outlined.LockOpen, "Let the AI read it") { menu = false; asking = Asking.Open }
            // The Inbox stays: thoughts land in it.
            if (slug != "inbox") Item(Icons.Outlined.DeleteOutline, "Delete", P.red) { menu = false; asking = Asking.Delete }
          }
        }
      } else BarLink("Done", busy == null) { done() }
      CloseOver()
    }
    val doing = busy
    if (doing != null) Row(Modifier.fillMaxWidth().padding(horizontal = 22.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      CircularProgressIndicator(Modifier.size(16.dp), color = P.ink3, strokeWidth = 2.dp)
      T(doing, 14, color = P.ink4, lines = 1)
    } else error?.let {
      Row(Modifier.fillMaxWidth().padding(horizontal = 22.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Dim(it, P.red, Modifier.weight(1f))
        BarIcon(Icons.Outlined.Close, "Dismiss") { error = null }
      }
    }
    if (mode == Mode.Sections) Row(
      Modifier.fillMaxWidth().padding(horizontal = 22.dp, vertical = 10.dp),
      horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
      Icon(Icons.Outlined.Edit, null, tint = P.accent, modifier = Modifier.size(18.dp))
      T("Edit mode: tap a pencil to change that section.", 14, color = P.ink3, modifier = Modifier.weight(1f))
      T("Whole note", 14, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { write() }.padding(6.dp))
    }
    if (mode == Mode.Text) {
      LaunchedEffect(Unit) { delay(150); try { focus.requestFocus() } catch (_: Exception) {} }
      BasicTextField(
        name, { name = it }, Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 20.dp), enabled = busy == null,
        textStyle = style(24, FontWeight.Bold, P.ink), cursorBrush = SolidColor(P.accent), singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
        decorationBox = { field -> Box { if (name.isEmpty()) T("Name", 24, FontWeight.Bold, color = P.ink4); field() } },
      )
      BasicTextField(
        words, { words = it }, Modifier.fillMaxWidth().weight(1f).imePadding().padding(horizontal = 22.dp, vertical = 12.dp).focusRequester(focus), enabled = busy == null,
        textStyle = style(16, FontWeight.Normal, P.ink, line = 25.sp), cursorBrush = SolidColor(P.accent),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        decorationBox = { field -> Box { if (words.text.isEmpty()) T("Write here", 16, color = P.ink4, line = 25); field() } },
      )
    } else {
      Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 22.dp, top = 20.dp, bottom = 120.dp)) {
        if (mode == Mode.Read) {
          parent?.let { p ->
            Row(
              Modifier.tap { Router.note(p.id)?.let(router::push) }.heightIn(min = 32.dp).padding(bottom = 12.dp),
              verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Icon(Icons.Outlined.Book, null, tint = P.ink3, modifier = Modifier.size(15.dp))
              T("In ${p.title}", 13, color = P.ink3, lines = 1)
              Icon(Icons.Outlined.ChevronRight, null, tint = P.ink3, modifier = Modifier.size(15.dp))
            }
          }
          // The notes in this notebook, newest first.
          if (notes.isNotEmpty()) Column(Modifier.padding(bottom = 20.dp)) {
            for (n in if (allNotes) notes else notes.take(5)) ListRow(n.title, n.updatedAt, onClick = { Router.note(n.id)?.let(router::push) })
            if (notes.size > 5 && !allNotes) T("All ${notes.size} notes", 14, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { allNotes = true }.padding(vertical = 12.dp))
          }
        }
        text?.let {
          CompositionLocalProvider(
            LocalRichHome provides home,
            LocalPageEdit provides PageEditor("", "", mode == Mode.Sections, { reloads++ }, { h, n -> section = h to n }, note = note),
            LocalRead provides source(it),
          ) { Markdown(it) }
          if (NoteText.split(it).second.isBlank()) Dim("Nothing here yet. Tap to write.", modifier = Modifier.tap { write() }.padding(vertical = 12.dp))
        }
        if (text == null && error == null) CircularProgressIndicator(color = P.ink3)
      }
    }
  }
  when (asking) {
    Asking.Private -> SureSheet(
      "Make it private?",
      "From now on the AI can’t open, list or search it, or anything in it. It’s encrypted, and opens only on your phone and other devices, at home or on Tailscale: not on the Mac itself, nor through the outside-home address.\n\nWhat’s past isn’t undone: chats that used it keep what they read, and older versions stay in LifeOS’s history on the Mac.",
      "Make private", { asking = null },
    ) { setPrivate(true) }
    Asking.Open -> SureSheet(
      "Let the AI read it?", "It’s no longer encrypted, and agents can read, search and add to it like your other notebooks.",
      "Let it", { asking = null },
    ) { setPrivate(false) }
    Asking.Delete -> SureSheet(
      if (inside) "Delete this note?" else "Delete this notebook?",
      when (notes.size) { 0 -> null; 1 -> "The note in it will go too."; else -> "The ${notes.size} notes in it will go too." },
      "Delete", { asking = null },
    ) { run("Deleting…") { Net.fire("DELETE", "/api/notebooks/$note"); router.back() } }
    null -> {}
  }
  section?.let { (h, n) -> SectionEditor("", "", h, n, { section = null }, { reloads++ }, note = note) }
}

@Composable
private fun Item(icon: ImageVector, label: String, color: Color = P.ink, onClick: () -> Unit) =
  DropdownMenuItem({ T(label, 16, color = color) }, onClick, leadingIcon = { Icon(icon, null, tint = if (color == P.ink) P.ink2 else color, modifier = Modifier.size(20.dp)) })
