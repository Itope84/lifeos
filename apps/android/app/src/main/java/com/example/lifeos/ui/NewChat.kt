package com.example.lifeos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CallSplit
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.example.lifeos.core.ChatDetail
import com.example.lifeos.core.ChatSummary
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.screens.LocalRouter

/** A ```newchat block: "title: …", optional "on: Claude|ChatGPT", then "brief:" and the brief on the lines after. */
@Serializable
data class NewChatProposal(val title: String, val brief: String, val on: String? = null)

fun parseNewChat(source: String): NewChatProposal {
  val lines = source.split("\n")
  val at = lines.indexOfFirst { Regex("^\\s*brief:", RegexOption.IGNORE_CASE).containsMatchIn(it) }
  val head = if (at >= 0) lines.take(at) else lines
  fun get(k: String) = head.firstNotNullOfOrNull {
    Regex("^\\s*$k:\\s*(.+)$", RegexOption.IGNORE_CASE).find(it)?.groupValues?.get(1)?.trim()?.trim('"', '\'')
  }
  val brief = if (at >= 0) (listOf(lines[at].replace(Regex("^\\s*brief:\\s*", RegexOption.IGNORE_CASE), "")) + lines.drop(at + 1)).joinToString("\n").trim() else ""
  return NewChatProposal(get("title") ?: "New chat", brief, get("on"))
}

/** The agent proposes a side chat; Start opens it with the brief as its first message. */
@Composable
fun NewChatCard(source: String, chatId: String?) {
  val p = remember(source) { parseNewChat(source) }
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  var started by remember(chatId, p.title) { mutableStateOf<String?>(null) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(chatId, p.title, fileVersion) {
    if (chatId == null) return@LaunchedEffect
    try {
      started = Net.get<ChatDetail>("/api/chats/$chatId").chat.spawned.firstOrNull { it.title == p.title }?.id
    } catch (_: Exception) {}
  }
  CardBox {
    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      Box(Modifier.size(40.dp).background(P.tint, RoundedCornerShape(10.dp)), contentAlignment = androidx.compose.ui.Alignment.Center) {
        Icon(Icons.Outlined.CallSplit, null, tint = P.accent, modifier = Modifier.size(20.dp))
      }
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        T("New chat${p.on?.let { " · $it" } ?: ""}", 13, color = P.ink4)
        T(p.title, 16, FontWeight.Medium, lines = 2)
      }
    }
    if (p.brief.isNotEmpty()) T(p.brief, 14, color = P.ink3, lines = 4, modifier = Modifier.padding(top = 6.dp))
    error?.let { T(it, 13, color = P.red, modifier = Modifier.padding(top = 4.dp)) }
    Row(Modifier.padding(top = 6.dp)) {
      val id = started
      if (id != null) Pill("Open chat", PillKind.Soft, small = true) { router.push(Route.Chat(id)) }
      else Pill(if (busy) "Starting…" else "Start", PillKind.Primary, small = true, enabled = !busy && chatId != null) {
        busy = true
        error = null
        scope.launch {
          try {
            val chat = Net.call<NewChatProposal, ChatSummary>("POST", "/api/chats/$chatId/spawn", p)
            started = chat.id
            router.push(Route.Chat(chat.id))
          } catch (e: Exception) {
            error = e.message
          } finally {
            busy = false
          }
        }
      }
    }
  }
}
