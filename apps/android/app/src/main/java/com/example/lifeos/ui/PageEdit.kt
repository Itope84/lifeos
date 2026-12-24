package com.example.lifeos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.example.lifeos.core.Net
import com.example.lifeos.core.NetError

/**
 * A page you can work on, as on the web: tick its checklists, fill in its inputs (drawn by the web's /embed), and
 * in edit mode rewrite a section. Provided by the page screens; null in chat replies, where all of this is
 * read-only. What you enter is saved into the page itself (PATCH /api/chats/<id>/page), so the agent reads it.
 * A note works the same way, saved through PATCH /api/notebooks/<scope>/<slug> (`note` is "<scope>/<slug>").
 */
class PageEditor(
  val chatId: String,
  /** page.md or pages/<name>.md */
  val page: String,
  val editing: Boolean,
  /** Fetch the page again after a save. */
  val reload: () -> Unit,
  /** Open a section to rewrite (edit mode's pencils). */
  val openSection: (String, Int) -> Unit,
  /** The note this is, when it's a note rather than a chat's page. */
  val note: String? = null,
) {
  /** Where edits go (PATCH) and sections come from (GET <target>/section). */
  val target: String get() = editTarget(chatId, note)
}

fun editTarget(chatId: String, note: String?) = if (note != null) "/api/notebooks/$note" else "/api/chats/$chatId/page"

val LocalPageEdit = compositionLocalOf<PageEditor?> { null }

/** A list item's checkbox: ticked or not, what to show, and its text as the server matches it. */
data class CheckItem(val checked: Boolean, val show: String, val key: String)

private fun norm(s: String) = s.split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")

fun checkItem(item: String): CheckItem? {
  if (item.length < 4 || item[0] != '[' || item[2] != ']' || item[3] != ' ') return null
  val mark = item[1]
  if (mark != ' ' && mark != 'x' && mark != 'X') return null
  val show = item.drop(4)
  // Its own lines only: a nested list item under it is a separate item to the server.
  val own = mutableListOf<String>()
  for (l in show.split("\n")) {
    val t = l.trim()
    if (own.isNotEmpty() && Regex("^([-*+]|\\d{1,3}[.)])\\s").containsMatchIn(t)) break
    own.add(t)
  }
  return CheckItem(mark != ' ', show, norm(own.joinToString(" ")))
}

/**
 * For each block, its place among same-text headings or checklist items (-1 for a plain item), as the server
 * counts them top to bottom.
 */
fun pageNths(blocks: List<MD.Block>): List<List<Int>> {
  val seen = mutableMapOf<String, Int>()
  fun next(k: String): Int = (seen[k] ?: 0).also { seen[k] = it + 1 }
  return blocks.map { b ->
    when (b) {
      is MD.Block.Heading -> listOf(next("h:" + norm(b.text)))
      is MD.Block.Items -> b.items.map { checkItem(it)?.let { c -> next("c:" + c.key) } ?: -1 }
      else -> emptyList()
    }
  }
}

@Serializable private data class CheckBody(val text: String, val nth: Int, val checked: Boolean)
@Serializable private data class CheckEdit(val name: String, val check: CheckBody)
@Serializable private data class SectionBody(val heading: String, val nth: Int, val base: String, val text: String)
@Serializable private data class SectionEdit(val name: String, val section: SectionBody)
@Serializable private data class SectionText(val text: String)

/** A checklist item: a box to tick (when the page allows it) and its text. */
@Composable
fun CheckRow(item: CheckItem, nth: Int, content: @Composable () -> Unit) {
  val edit = LocalPageEdit.current
  val scope = rememberCoroutineScope()
  var on by remember(item.checked) { mutableStateOf(item.checked) }
  Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
    Icon(
      if (on) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank,
      if (on) "Ticked" else "Not ticked",
      tint = if (on) P.accent else P.ink3,
      modifier = Modifier.padding(top = 2.dp).size(22.dp).tap(enabled = edit != null) {
        val e = edit ?: return@tap
        val next = !on
        on = next
        scope.launch {
          try {
            Net.fire("PATCH", e.target, CheckEdit(e.page, CheckBody(item.key, nth, next)))
            e.reload()
          } catch (_: Exception) {
            on = !next
          }
        }
      },
    )
    Box(Modifier.weight(1f).alpha(if (on) 0.6f else 1f)) { content() }
  }
}

/** The pencil beside a heading in edit mode. */
@Composable
fun SectionPencil(heading: String, nth: Int) {
  val edit = LocalPageEdit.current ?: return
  if (!edit.editing) return
  Box(
    Modifier.size(32.dp).background(P.tint, CircleShape).tap { edit.openSection(heading, nth) }
      .semantics { contentDescription = "Edit $heading" },
    contentAlignment = Alignment.Center,
  ) {
    Icon(Icons.Outlined.Edit, null, tint = P.accent, modifier = Modifier.size(16.dp))
  }
}

/** Rewrite one section of a page in markdown. Refused (and offered the latest) if the agent changed it meanwhile. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SectionEditor(chatId: String, page: String, heading: String, nth: Int, onClose: () -> Unit, onSaved: () -> Unit, note: String? = null) {
  val target = editTarget(chatId, note)
  val scope = rememberCoroutineScope()
  var base by remember { mutableStateOf<String?>(null) }
  var text by remember { mutableStateOf("") }
  var error by remember { mutableStateOf<String?>(null) }
  var saving by remember { mutableStateOf(false) }
  suspend fun load() {
    try {
      val s: SectionText = Net.get("$target/section", mapOf("name" to page, "heading" to heading, "nth" to "$nth"))
      base = s.text
      text = s.text
      error = null
    } catch (e: Exception) {
      error = e.message ?: "Couldn't load the section."
    }
  }
  LaunchedEffect(Unit) { load() }
  ModalBottomSheet(onDismissRequest = { if (!saving) onClose() }, containerColor = P.surface, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
    Column(Modifier.padding(horizontal = 22.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      T("Edit “$heading”", 18, FontWeight.SemiBold, color = P.ink)
      if (base == null && error == null) Dim("Loading…")
      if (base != null) TextField(
        text, { text = it },
        modifier = Modifier.fillMaxWidth().heightIn(min = 220.dp, max = 460.dp),
        textStyle = style(14, FontWeight.Normal, P.ink, Fonts.mono, line = 20.sp()),
        shape = RoundedCornerShape(12.dp),
        colors = TextFieldDefaults.colors(
          focusedContainerColor = P.tint, unfocusedContainerColor = P.tint, focusedIndicatorColor = Color.Transparent,
          unfocusedIndicatorColor = Color.Transparent, cursorColor = P.accent, focusedTextColor = P.ink, unfocusedTextColor = P.ink,
        ),
      )
      error?.let { T(it, 14, FontWeight.Normal, color = P.red) }
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
        T("Cancel", 15, color = P.ink3, modifier = Modifier.tap { onClose() }.padding(8.dp))
        if (error != null && base != null) T("Load latest", 15, color = P.accent, modifier = Modifier.tap { scope.launch { load() } }.padding(8.dp))
        val can = base != null && !saving && text != base
        T(if (saving) "Saving…" else "Save", 15, FontWeight.SemiBold, color = if (can) P.accent else P.ink4,
          modifier = Modifier.tap(enabled = can) {
            val b = base ?: return@tap
            saving = true
            scope.launch {
              try {
                Net.fire("PATCH", target, SectionEdit(page, SectionBody(heading, nth, b, text)))
                onSaved()
                onClose()
              } catch (e: NetError) {
                error = if (e.status == 409) "The agent changed this section while you were editing. Load the latest version to edit it (your changes will go)."
                else e.message
              } catch (e: Exception) {
                error = e.message
              }
              saving = false
            }
          }.padding(8.dp))
      }
    }
  }
}

private fun Int.sp() = androidx.compose.ui.unit.TextUnit(this.toFloat(), androidx.compose.ui.unit.TextUnitType.Sp)
