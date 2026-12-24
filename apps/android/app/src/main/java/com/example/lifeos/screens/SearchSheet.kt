package com.example.lifeos.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import com.example.lifeos.core.Net
import com.example.lifeos.core.SearchHit
import com.example.lifeos.ui.BarIcon
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Segments
import com.example.lifeos.ui.T
import com.example.lifeos.ui.ago
import com.example.lifeos.ui.hairline
import com.example.lifeos.ui.style
import com.example.lifeos.ui.tap

/** What the search box looks through. */
enum class SearchIn(val hint: String, val word: String) {
  All("Search notes and chats", ""), Chats("Search chats", "chats"), Notes("Search notes", "notes")
}

/** The magnifier at the top of Home, Chats and Notebooks: the same search, opened on what the page lists. */
@Composable
internal fun SearchButton(place: SearchIn) {
  val panel = LocalPanel.current
  BarIcon(Icons.Outlined.Search, "Search") { panel.search = place }
}

private val SearchHit.isNote get() = where.startsWith("notebook ")
private val SearchHit.label
  get() = when {
    where.startsWith("notebook private/") -> "Private note"
    isNote -> "Note"
    kind == "learn" -> "Lesson"
    kind == "home" -> "Home chat"
    kind == "view" -> "View"
    else -> "Chat"
  }

/** Search notes and chats, or only one of them. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SearchSheet(within: SearchIn) {
  val panel = LocalPanel.current
  val router = LocalRouter.current
  var place by remember { mutableStateOf(within) }
  var q by remember { mutableStateOf("") }
  var all by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
  // The words `all` was found with; empty before the first answer.
  var found by remember { mutableStateOf("") }
  var error by remember { mutableStateOf<String?>(null) }
  val focus = remember { FocusRequester() }
  val term = q.trim()
  val hits = all.filter { place == SearchIn.All || it.isNote == (place == SearchIn.Notes) }
  fun go(h: SearchHit) {
    panel.search = null
    val parts = h.where.split(" ")
    if (parts.size < 2) return
    if (parts[0] == "chat") router.open(android.net.Uri.parse("lifeos://chat/${parts[1]}")) else router.openNote(parts[1])
  }
  LaunchedEffect(term) {
    if (term.length < 2) { all = emptyList(); found = ""; error = null; return@LaunchedEffect }
    delay(250)
    try {
      all = Net.get("/api/search", mapOf("q" to term)); found = term; error = null
    } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message }
  }
  LaunchedEffect(Unit) { delay(200); try { focus.requestFocus() } catch (_: Exception) {} }
  ModalBottomSheet(
    onDismissRequest = { panel.search = null },
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = P.surface,
  ) {
    Column(Modifier.fillMaxHeight(0.9f).imePadding()) {
      Row(Modifier.fillMaxWidth().hairline(P.rule).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Search, null, tint = P.ink3)
        TextField(
          q, { q = it }, Modifier.weight(1f).focusRequester(focus),
          placeholder = { T(place.hint, 17, color = P.ink4) },
          textStyle = style(17, FontWeight.Normal, P.ink), singleLine = true,
          keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
          keyboardActions = KeyboardActions(onSearch = { hits.firstOrNull()?.let(::go) }),
          colors = TextFieldDefaults.colors(focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent, focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = P.accent),
        )
        if (q.isNotEmpty()) BarIcon(Icons.Outlined.Close, "Clear") { q = "" }
      }
      Box(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
        Segments(listOf(SearchIn.All to "All", SearchIn.Chats to "Chats", SearchIn.Notes to "Notes"), place) { place = it }
      }
      LazyColumn {
        items(hits) { h ->
          Column(Modifier.fillMaxWidth().tap { go(h) }.padding(horizontal = 18.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
              T(h.title, 16, FontWeight.Medium, lines = 1, modifier = Modifier.weight(1f))
              T(listOf(if (place == SearchIn.All || h.label != "Chat") h.label else "", h.at?.let(::ago).orEmpty()).filter { it.isNotEmpty() }.joinToString(" · "), 12, color = P.ink4, lines = 1)
            }
            if (h.snippet.isNotEmpty()) T(h.snippet, 14, color = P.ink4, lines = 2)
          }
        }
        val why = error
        if (why != null) item { Dim(why, P.red, Modifier.padding(18.dp)) }
        else if (hits.isEmpty() && found.isNotEmpty() && found == term) item {
          Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Dim(if (all.isEmpty()) "Nothing found for “$found”." else "Nothing in your ${place.word}.")
            if (all.isNotEmpty()) {
              val other = if (place == SearchIn.Chats) SearchIn.Notes else SearchIn.Chats
              T("${all.size} in your ${other.word}", 15, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap { place = other })
            }
          }
        }
      }
    }
  }
}
