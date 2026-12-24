package com.example.lifeos.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FormatListBulleted
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.example.lifeos.core.Approval
import com.example.lifeos.core.HomeData
import com.example.lifeos.core.HomeItem
import com.example.lifeos.core.Net
import com.example.lifeos.core.Route
import com.example.lifeos.core.TaskItem
import com.example.lifeos.core.Weather
import com.example.lifeos.ui.BarIcon
import com.example.lifeos.ui.CardBox
import com.example.lifeos.ui.CheckBox
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.Fonts
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.SectionBlock
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TitleText
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.ago
import com.example.lifeos.ui.style
import com.example.lifeos.ui.tap
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

private val dayFmt = DateTimeFormatter.ofPattern("EEE d MMM", Locale.UK)

/** The prompt that turns a Learn ask into a topic (apps/app/src/lib/chats.ts). */
fun learnPrompt(text: String) =
  "$text\n\nThis is a new Learn topic. Ask me one or two short questions about what I already know and why I want this, then build page.md: one lesson if this fits a sitting, or, for a long subject, a course (intro, outline of chapters, Chapter 1 only)."

@Serializable private data class TextBody(val text: String)
@Serializable private data class AskBody(val text: String, val files: List<String>)
@Serializable private data class DoneBody(val done: Boolean)

/** Home, as on the web: greeting, weather, the brief, the big composer, then waiting, today, next, worth knowing. */
@Composable
fun HomeScreen() {
  val store = LocalStore.current
  val router = LocalRouter.current
  val panel = LocalPanel.current
  val scope = rememberCoroutineScope()
  var home by remember { mutableStateOf<HomeData?>(null) }
  var weather by remember { mutableStateOf<Weather?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  PanelChat("home")

  suspend fun load() {
    try { home = Net.get("/api/home"); error = null } catch (e: Exception) { error = e.message }
  }
  LaunchedEffect(store.homeVersion) { load() }
  LaunchedEffect(Unit) { weather = try { Net.get("/api/weather") } catch (_: Exception) { null } }

  fun tick(t: TaskItem) = scope.launch { try { Net.fire("PATCH", "/api/tasks/${t.id}", DoneBody(!t.done)) } catch (_: Exception) {}; load() }
  fun dismiss(i: HomeItem) = scope.launch { try { Net.fire("POST", "/api/home/dismiss", TextBody(i.text)) } catch (_: Exception) {}; load() }

  val board = home?.board
  val tasks = home?.tasks.orEmpty().associateBy { it.id }
  val onBoard = ((board?.needsYou.orEmpty()) + (board?.pickUpNext.orEmpty())).mapNotNull { it.taskId }.toSet()
  val next = board?.pickUpNext.orEmpty() + home?.tasks.orEmpty().filter { it.id !in onBoard }.map { HomeItem(text = it.text, due = it.due, taskId = it.id) }
  val waiting = store.approvals.size + (board?.needsYou?.size ?: 0)

  Screen(bar = {
    TopBar("Home", LocalDate.now().format(dayFmt)) {
      SearchButton(SearchIn.All)
      Spacer(Modifier.width(18.dp))
      BarIcon(Icons.Outlined.Folder, "Files") { router.push(Route.Files()) }
      Spacer(Modifier.width(18.dp))
      BarIcon(Icons.Outlined.Settings, "Settings") { router.push(Route.Settings) }
    }
  }) {
    item {
      Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        TitleText(greeting())
        val w = weather
        if (w?.now != null && w.today != null) {
          Dim("${w.now.temp.roundToInt()}° ${w.now.sky} · ${w.today.min.roundToInt()}–${w.today.max.roundToInt()}°${if (w.today.rain >= 40) " · ${w.today.rain}% chance of rain" else ""}")
        }
        T(board?.headline ?: if (home?.building == true) "Putting today together…" else "Your briefing is written each morning at about 3.", 17, color = P.ink3, line = 26)
      }
    }
    item {
      Composer(
        placeholder = "Capture a thought, start a chat, or ask anything…", sendLabel = "Ask", big = true, draft = "home",
        actions = listOf(
          ComposerAction("Add task", Icons.Outlined.FormatListBulleted) { t -> Net.fire("POST", "/api/tasks", TextBody(t)); load() },
          ComposerAction("Learn", Icons.Outlined.School) { t -> router.push(Route.Chat(store.newChat(learnPrompt(t), kind = "learn"))) },
          ComposerAction("New chat", Icons.Outlined.Add) { t -> router.push(Route.Chat(store.newChat(t))) },
        ),
      ) { t, files ->
        Net.fire("POST", "/api/home/ask", AskBody(t, files))
        panel.chat = "home"
        panel.open = true
      }
    }
    error?.let { item { Dim(it, P.red) } }
    if (waiting > 0) item {
      SectionBlock("Waiting on you", waiting) {
        store.approvals.forEach { ApprovalCard(it) }
        board?.needsYou.orEmpty().forEachIndexed { n, i ->
          ItemCard(i, store.approvals.isEmpty() && n == 0, i.taskId?.let { tasks[it] }, ::tick, ::dismiss)
        }
      }
    }
    board?.today?.takeIf { it.isNotEmpty() }?.let { today ->
      item {
        SectionBlock("Today") {
          Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
            for (i in today) {
              Row(Modifier.tap(i.chatId != null) { i.chatId?.let { router.push(Route.Chat(it)) } }, horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                T(i.time ?: "", 14, family = Fonts.mono, color = P.ink3, modifier = Modifier.width(56.dp).padding(top = 3.dp))
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                  T(i.text, 16, FontWeight.Medium)
                  i.detail?.let { T(it, 14, color = P.ink3, line = 20) }
                  if (i.chatId != null) T("Open", 15, color = P.link, modifier = Modifier.padding(top = 4.dp))
                }
              }
            }
          }
        }
      }
    }
    if (next.isNotEmpty()) item {
      SectionBlock("Pick up next") {
        next.forEachIndexed { n, i -> ItemCard(i, n == 0 && i.taskId != null, i.taskId?.let { tasks[it] }, ::tick, ::dismiss) }
      }
    }
    board?.worthKnowing?.takeIf { it.isNotEmpty() }?.let { worth ->
      item {
        SectionBlock("Worth knowing") {
          Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            for (i in worth) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
              T(i.text, 16, FontWeight.Medium)
              i.detail?.let { T(it, 14, color = P.ink3, line = 20) }
            }
          }
        }
      }
    }
    item {
      Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Dim(if (home?.building == true) "Rebuilding Home…" else board?.let { "Built ${ago(it.builtAt)} ago" } ?: "", modifier = Modifier.weight(1f))
        if (home?.building == false) Pill("Rebuild now", PillKind.Plain, small = true) {
          scope.launch { try { Net.fire("POST", "/api/home/rebuild") } catch (_: Exception) {}; load() }
        }
      }
    }
  }
}

private fun greeting(): String {
  val h = LocalTime.now().hour
  return if (h < 12) "Good morning" else if (h < 18) "Good afternoon" else "Good evening"
}

/** A task (tick, due, who it's from, dismiss) or a chat (open). */
@Composable
private fun ItemCard(item: HomeItem, hot: Boolean, task: TaskItem?, tick: (TaskItem) -> Unit, dismiss: (HomeItem) -> Unit) {
  val router = LocalRouter.current
  val work = task == null && item.chatId != null
  CardBox(hot = hot, mute = work, modifier = Modifier.tap(work) { item.chatId?.let { router.push(Route.Chat(it)) } }) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      if (task != null) CheckBox(task.done, Modifier.padding(top = 2.dp)) { tick(task) }
      // Not a saved task: ticking it clears it from Home, same as on the web.
      else if (!work) CheckBox(false, Modifier.padding(top = 2.dp)) { dismiss(item) }
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val ink = if (work) P.ink2 else P.ink
        val ink4 = P.ink4
        Text(
          buildAnnotatedString {
            withStyle(SpanStyle(color = ink, textDecoration = if (task?.done == true) TextDecoration.LineThrough else null)) { append(item.text) }
            item.due?.let { withStyle(SpanStyle(color = ink4, fontSize = 14.sp, fontWeight = FontWeight.Normal)) { append("  ${dueLabel(it)}") } }
          },
          style = style(16, FontWeight.Medium, line = 22.sp),
        )
        if (item.from != null || item.detail != null) {
          val ink2 = P.ink2
          Text(
            buildAnnotatedString {
              item.from?.let { withStyle(SpanStyle(color = ink2)) { append("$it. ") } }
              append(item.detail ?: "")
            },
            style = style(14, FontWeight.Normal, P.ink3, line = 20.sp),
          )
        }
      }
      if (work) T("Open", 15, FontWeight.SemiBold, color = P.ink3, modifier = Modifier.padding(top = 3.dp))
      else Icon(Icons.Outlined.Close, "Dismiss", tint = P.ink4, modifier = Modifier.size(18.dp).tap { dismiss(item) })
    }
  }
}

/** "2026-12-07" → "Mon 7 Dec"; anything else as written. */
private fun dueLabel(due: String): String = try { LocalDate.parse(due).format(dayFmt) } catch (_: Exception) { due }

@Serializable private data class DecisionBody(val decision: String)

/** An agent asking before it acts: Allow, Always in this chat (not for writes), No. */
@Composable
fun ApprovalCard(a: Approval) {
  if (a.secret != null) {
    CardBox(hot = true) { SecretForm(a, a.secret) }
    return
  }
  val store = LocalStore.current
  val scope = rememberCoroutineScope()
  var sent by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  fun decide(d: String) {
    sent = true
    scope.launch { try { store.decide(a, d) } catch (e: Exception) { error = e.message; sent = false } }
  }
  CardBox(hot = true) {
    T(a.chatTitle.uppercase(), 12, FontWeight.Bold, color = P.ink4, tracking = 1.2)
    T(a.action, 16, FontWeight.Medium)
    a.reason?.let { T(it, 14, color = P.ink2, line = 20) }
    T(a.input, 12, family = Fonts.mono, color = P.ink3, lines = 6, modifier = Modifier.fillMaxWidth().background(P.surface, RoundedCornerShape(8.dp)).padding(10.dp))
    error?.let { Dim(it, P.red) }
    Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Pill("Allow", small = true, enabled = !sent) { decide("once") }
      if (!a.write) Pill("Always in this chat", PillKind.Soft, small = true, enabled = !sent) { decide("chat") }
      Pill("No", PillKind.Plain, small = true, enabled = !sent) { decide("no") }
    }
  }
}
