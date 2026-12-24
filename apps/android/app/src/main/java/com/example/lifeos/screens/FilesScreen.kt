package com.example.lifeos.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.example.lifeos.core.Artifact
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.Field
import com.example.lifeos.ui.Files
import com.example.lifeos.ui.ListRow
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.Segments
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.fileIcon
import com.example.lifeos.ui.fileLine

private val FILTERS = listOf(
  "all" to "All", "document" to "Documents", "slides" to "Slides", "sheet" to "Sheets",
  "page" to "Pages", "image" to "Images", "other" to "Other",
)

/** The gallery: everything agents have made across your chats (or one chat's files, with what you attached). */
@Composable
fun FilesScreen(chat: String?) {
  val store = LocalStore.current
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  var files by remember { mutableStateOf<List<Artifact>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var q by remember { mutableStateOf("") }
  var filter by remember { mutableStateOf("all") }
  var deleting by remember { mutableStateOf<Artifact?>(null) }
  var reload by remember { mutableIntStateOf(0) }
  PanelChat(null)
  LaunchedEffect(chat, store.listVersion, reload) {
    try {
      files = Net.get("/api/artifacts", if (chat == null) emptyMap() else mapOf("chat" to chat))
      error = null
    } catch (e: Exception) { error = e.message }
  }
  val named = FILTERS.map { it.first }.toSet() - setOf("all", "other")
  val shown = files.orEmpty().filter {
    (filter == "all" || if (filter == "other") it.kind !in named else it.kind == filter) && it.name.contains(q.trim(), ignoreCase = true)
  }

  deleting?.let { f ->
    AlertDialog(
      onDismissRequest = { deleting = null },
      containerColor = P.surface,
      title = { T("Delete ${f.name}?", 18, FontWeight.Bold) },
      text = { T("Its card in the chat will say the file is missing.", 15, color = P.ink2) },
      confirmButton = {
        com.example.lifeos.ui.Pill("Delete", com.example.lifeos.ui.PillKind.Danger) {
          deleting = null
          scope.launch {
            try { Net.send("DELETE", "/api/artifacts", query = mapOf("chat" to f.chatId, "path" to f.path)) } catch (e: Exception) { error = e.message }
            reload++
          }
        }
      },
      dismissButton = { com.example.lifeos.ui.Pill("Cancel", com.example.lifeos.ui.PillKind.Plain) { deleting = null } },
    )
  }

  Screen(bar = { TopBar("Files", files?.size?.toString(), onBack = { router.back() }) { CloseOver() } }) {
    item {
      Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(q, { q = it }, "Search by name")
        Box(Modifier.horizontalScroll(rememberScrollState())) { Segments(FILTERS, filter) { filter = it } }
      }
    }
    item {
      Column {
        for (f in shown) FileRow(f, chat, onGo = { router.push(Route.Chat(f.chatId)) }, onDelete = { deleting = f })
        if (files == null && error == null) CircularProgressIndicator(color = P.ink3)
        if (files != null && shown.isEmpty()) Dim(
          if (files.orEmpty().isNotEmpty()) "Nothing matches."
          else if (chat == null) "Nothing yet. Files your chats make show up here." else "This chat has no files yet.",
        )
        error?.let { Dim(it, P.red) }
      }
    }
  }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileRow(f: Artifact, chat: String?, onGo: () -> Unit, onDelete: () -> Unit) {
  val ctx = LocalContext.current
  var menu by remember { mutableStateOf(false) }
  val from = if (chat == null) f.chatTitle else if (f.path.startsWith("attachments/")) "You attached this" else "Made here"
  Box {
    Row(
      Modifier.fillMaxWidth().combinedClickable(onClick = { Files.open(ctx, f) }, onLongClick = { menu = true }),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Icon(fileIcon(f.kind), null, tint = P.accent, modifier = Modifier.size(22.dp))
      Box(Modifier.weight(1f)) { ListRow(f.name, at = f.updatedAt, detail = "${fileLine(f)} · $from") }
    }
    DropdownMenu(menu, { menu = false }, containerColor = P.surface) {
      DropdownMenuItem({ T("Open", 15) }, { menu = false; Files.open(ctx, f) })
      DropdownMenuItem({ T("Share", 15) }, { menu = false; Files.share(ctx, f) })
      DropdownMenuItem({ T("Save to Downloads", 15) }, { menu = false; Files.save(ctx, f) })
      if (chat == null) DropdownMenuItem({ T("Go to chat", 15) }, { menu = false; onGo() })
      if (f.path.startsWith("artifacts/")) DropdownMenuItem({ T("Delete", 15, color = P.red) }, { menu = false; onDelete() })
    }
  }
}
