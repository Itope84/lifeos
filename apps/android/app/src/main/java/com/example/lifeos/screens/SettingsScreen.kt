package com.example.lifeos.screens

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.QrCode
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import com.example.lifeos.BuildConfig
import com.example.lifeos.core.Briefing
import com.example.lifeos.core.Browsers
import com.example.lifeos.core.Commute
import com.example.lifeos.core.Me
import com.example.lifeos.core.Net
import com.example.lifeos.core.Person
import com.example.lifeos.core.Place
import com.example.lifeos.core.Route
import com.example.lifeos.core.UserSettings
import com.example.lifeos.core.Weather
import com.example.lifeos.device.LocationPermissionActivity
import com.example.lifeos.device.Notify
import com.example.lifeos.device.PhoneLocation
import com.example.lifeos.ui.CardBox
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.Field
import com.example.lifeos.ui.Fonts
import com.example.lifeos.ui.ListRow
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.SectionBlock
import com.example.lifeos.ui.Segments
import com.example.lifeos.ui.T
import com.example.lifeos.ui.ToggleRow
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.WebPage
import com.example.lifeos.ui.ago
import com.example.lifeos.ui.hairline
import com.example.lifeos.ui.tap
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Settings: a short list of pages, as on the web and iPhone. Only what applies to an Android phone is here. */
val SETTINGS_PAGES = listOf(
  Triple("device", "This device", "Look, notifications, location, outside home, the phone browser, sign out"),
  Triple("models", "Models", "Which engine and model chats, Home and helpers use"),
  Triple("briefing", "Briefing", "What the morning Home run reads: calendar, mail, news"),
  Triple("apps", "Apps", "The household apps agents can use"),
  Triple("browsers", "Browsers", "Which browsers agents can drive"),
  Triple("secrets", "Cards and sign-ins", "Saved for agents to pay and sign in with"),
  Triple("notebooks", "Notebooks and blocks", "Filing after chats, the block library"),
  Triple("people", "People and devices", "Who uses LifeOS, and where they are signed in"),
  Triple("ops", "Ops", "Schedules, runs, usage"),
)

@Composable
fun SettingsScreen() {
  val router = LocalRouter.current
  var me by remember { mutableStateOf<Me?>(null) }
  PanelChat(null)
  LaunchedEffect(Unit) { me = try { Net.get("/api/me") } catch (_: Exception) { null } }
  Screen(bar = { TopBar("Settings", me?.person?.name, onBack = { router.back() }) }) {
    item {
      Column {
        for ((id, title, about) in SETTINGS_PAGES) {
          Row(
            Modifier.fillMaxWidth().hairline(P.rule).tap { router.push(if (id == "ops") Route.Ops else Route.SettingsPage(id)) }.padding(vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
              T(title, 16)
              T(about, 13, color = P.ink3)
            }
            Icon(Icons.Outlined.ChevronRight, null, tint = P.ink3)
          }
        }
      }
    }
    item { Dim("LifeOS ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})") }
  }
}

/** The web's Ops page (schedules, runs, usage) inside the app. */
@Composable
fun OpsScreen() {
  val router = LocalRouter.current
  PanelChat(null)
  Column(Modifier.fillMaxSize().background(P.canvas)) {
    TopBar("Ops", onBack = { router.back() })
    WebPage("/ops")
  }
}

/** Any page of the web app in a web view (Ops, the Mac browser from a link). */
@Composable
fun WebScreen(title: String, path: String) {
  val router = LocalRouter.current
  PanelChat(null)
  Column(Modifier.fillMaxSize().background(P.canvas)) {
    TopBar(title, onBack = { router.back() })
    WebPage(path)
  }
}

/** The agents' Chrome on the Mac, live: sign in to a site there once and agents use it from then on. */
@Composable
fun MacBrowserScreen(open: String?) {
  val router = LocalRouter.current
  PanelChat(null)
  Column(Modifier.fillMaxSize().background(P.canvas)) {
    TopBar("Mac browser", onBack = { router.back() })
    WebPage("/browser" + (open?.let { "?open=${Uri.encode(it)}" } ?: ""))
  }
}

/** One settings page. */
@Composable
fun SettingsPageScreen(id: String) {
  val router = LocalRouter.current
  val scope = rememberCoroutineScope()
  var me by remember { mutableStateOf<Me?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  val store = LocalStore.current
  PanelChat(null)
  suspend fun load() {
    try { me = Net.get<Me>("/api/me").also { store.dictationTidy = it.settings.dictationTidy }; error = null } catch (e: Exception) { error = e.message }
  }
  LaunchedEffect(id) { load() }
  /** PATCH /api/settings with one part, then reload. */
  val save: (JsonObject) -> Unit = { patch ->
    scope.launch {
      try { Net.send("PATCH", "/api/settings", Net.rawBody(patch.toString())); load() } catch (e: Exception) { error = e.message }
    }
  }
  Screen(bar = { TopBar(SETTINGS_PAGES.firstOrNull { it.first == id }?.second ?: "Settings", onBack = { router.back() }) }) {
    val m = me
    if (m == null) item { Dim(error ?: "Loading…") }
    else when (id) {
      "device" -> item { DevicePage(m) }
      "models" -> item { ModelsPage(m.settings, save) }
      "briefing" -> item { BriefingPage(m.settings.briefing, save) }
      "apps" -> item { AppsPage() }
      "browsers" -> item { BrowsersPage(m.settings.browsers, save) }
      "notebooks" -> item { NotebooksPage(m.settings.backstop, m.person.admin, save) }
      "people" -> item { PeoplePage(m.person) }
      "secrets" -> item { SecretsPage() }
      else -> item { Dim("No such settings page.") }
    }
    if (me != null) error?.let { item { Dim(it, P.red) } }
  }
}

private fun obj(key: String, value: JsonElement) = buildJsonObject { put(key, value) }

@Composable
private fun Label(text: String) = T(text, 15, FontWeight.Medium)

// This device

@Serializable data class EnrolLink(val link: String, val expiresAt: String)
@Serializable private data class Version(val versionCode: Long? = null, val builtAt: String? = null)
@Serializable private class Empty

@Composable
private fun DevicePage(me: Me) {
  val act = LocalActivity.current
  val session = LocalSession.current
  val store = LocalStore.current
  val router = LocalRouter.current
  val ctx = LocalContext.current
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  var note by remember { mutableStateOf<String?>(null) }
  var enrol by remember { mutableStateOf<EnrolLink?>(null) }
  var version by remember { mutableStateOf<Version?>(null) }
  var location by remember { mutableStateOf(locationAccess(ctx)) }
  LaunchedEffect(Unit) {
    version = try { Net.json.decodeFromString(Net.send("GET", "/android/version.json")) } catch (_: Exception) { null }
    while (true) { delay(1500); location = locationAccess(ctx) }
  }
  Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
    SectionBlock("Look") {
      Segments(listOf("system" to "Match device", "light" to "Light", "dark" to "Dark"), act.appearance) { act.chooseAppearance(it) }
      Segments(listOf("original" to "Original", "signals" to "Signals"), act.look) { act.chooseStyle(it) }
    }
    SectionBlock("Notifications") {
      Dim("Approvals, finished replies, reminders and alarms, through LifeOS's own connection (no Google push). Allow, No and Reply work from the notification.")
      if (Notify.hasPermission(ctx) && note == null) Dim("On for this phone.")
      else Pill("Turn on for this phone", PillKind.Plain, small = true) {
        act.askNotifications()
        note = if (Notify.hasPermission(ctx)) "On." else "Allow LifeOS in the phone's Settings › Notifications if nothing asked."
      }
      note?.let { Dim(it) }
    }
    SectionBlock("Location") {
      Dim(
        when (location) {
          "always" -> "Allowed all the time: weather where you are, and “tell me when I’m near…” works with the app closed."
          "foreground" -> "Allowed while LifeOS is open. “Tell me when I’m near…” needs “Allow all the time”."
          else -> "Off. Location gives weather where you are and “tell me when I’m near…”."
        },
      )
      if (location != "always") Pill(if (location == "none") "Allow location" else "Allow all the time", PillKind.Soft, Icons.Outlined.LocationOn, small = true) {
        ctx.startActivity(Intent(ctx, LocationPermissionActivity::class.java).putExtra(LocationPermissionActivity.EXTRA_BACKGROUND, true))
      }
    }
    SectionBlock("Outside home") {
      Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val out = session.outside
        if (out != null) ListRow("This phone works anywhere", detail = "${out.removePrefix("https://")} · now on ${if (Net.usesOutside) "the outside address" else "the home address"}")
        else {
          Dim("Away from the home Wi-Fi, LifeOS is reached at its outside address, which only lets in devices with their own certificate.")
          Pill(if (busy) "Setting up…" else "Use outside home", small = true, enabled = !busy) {
            busy = true; error = null
            scope.launch { try { session.useOutside() } catch (e: Exception) { error = e.message }; busy = false }
          }
        }
        error?.let { Dim(it, P.red) }
        Pill("Add a device", PillKind.Soft, Icons.Outlined.QrCode, small = true) {
          scope.launch { try { enrol = Net.call("POST", "/api/people/${me.person.id}/enrol", Empty()) } catch (e: Exception) { error = e.message } }
        }
      }
    }
    SectionBlock("Phone browser") {
      Dim("Agents can use this phone's browser for pages that need you signed in, or that need clicking through. It hands over to you for logins, codes and payments.")
      Pill("Open the phone browser", PillKind.Soft, Icons.Outlined.Language, small = true) { act.browser().open() }
    }
    SectionBlock("This phone") {
      Column {
        ListRow("Signed in as ${me.person.name}", detail = session.server.removePrefix("https://"))
        ListRow("Live link", detail = if (store.connected) "Connected" else "Reconnecting…")
        ListRow("App version", detail = "${BuildConfig.VERSION_CODE}${version?.versionCode?.let { if (it > BuildConfig.VERSION_CODE) " · a newer one is ready" else " · up to date" } ?: ""}")
      }
      if ((version?.versionCode ?: 0) > BuildConfig.VERSION_CODE) Pill("Get the latest", PillKind.Soft, Icons.Outlined.SystemUpdate, small = true) {
        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${Net.home()}/android/lifeos.apk")))
      }
      Pill("Sign out ${me.person.name}", PillKind.Danger, small = true) { session.signOut() }
    }
  }
  enrol?.let { AddDeviceSheet(it) { enrol = null } }
}

private fun locationAccess(ctx: android.content.Context) = when {
  !PhoneLocation.hasForeground(ctx) -> "none"
  PhoneLocation.hasBackground(ctx) -> "always"
  else -> "foreground"
}

/** The QR a new phone scans (in LifeOS, or the Camera on iPhone): it sets itself up, certificate and sign-in. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddDeviceSheet(link: EnrolLink, onClose: () -> Unit) {
  val bmp = remember(link.link) { qr(link.link) }
  val until = try { DateTimeFormatter.ofPattern("HH:mm").format(Instant.parse(link.expiresAt).atZone(ZoneId.systemDefault())) } catch (_: Exception) { "" }
  ModalBottomSheet(onDismissRequest = onClose, containerColor = P.surface) {
    Column(Modifier.fillMaxWidth().padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(22.dp)) {
      T("Add a device", 22, FontWeight.Bold)
      Image(bmp.asImageBitmap(), "QR code", Modifier.widthIn(max = 280.dp).fillMaxWidth().background(Color.White, RoundedCornerShape(16.dp)).padding(16.dp), filterQuality = FilterQuality.None)
      T("On the new phone, install LifeOS, then scan this code (Scan QR code in the app; the Camera on an iPhone). It works once, until $until.", 15, color = P.ink3, line = 21)
    }
  }
}

private fun qr(text: String): Bitmap {
  val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0)
  val bmp = Bitmap.createBitmap(m.width, m.height, Bitmap.Config.ARGB_8888)
  for (x in 0 until m.width) for (y in 0 until m.height) bmp.setPixel(x, y, if (m[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
  return bmp
}

// Models

@Serializable data class ModelOption(val id: String, val label: String)
@Serializable data class UsageWindow(val usedPercent: Double, val resetsAt: Long? = null, val minutes: Int? = null)
@Serializable data class SideLimits(
  val name: String,
  val fiveHour: UsageWindow? = null,
  val week: UsageWindow? = null,
  val blocked: Boolean = false,
  val used: Double = 0.0,
  val freeAt: Long? = null,
)

/** "19:00" today, "Tue 19:00" later. */
private fun resetTime(ms: Long): String {
  val t = java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault())
  val time = java.time.format.DateTimeFormatter.ofPattern("HH:mm").format(t)
  return if (t.toLocalDate() == java.time.LocalDate.now()) time
  else java.time.format.DateTimeFormatter.ofPattern("EEE", java.util.Locale.UK).format(t) + " " + time
}

/** One subscription's two windows as bars (Settings › Models › Usage left). */
@Composable
private fun Meter(side: SideLimits) {
  Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    T(side.name + if (side.blocked) " · used up" + (side.freeAt?.let { " until ${resetTime(it)}" } ?: "") else "", 16)
    if (side.fiveHour == null && side.week == null) Dim("Not reported yet: it shows after the next chat on it.")
    for ((name, w) in listOf("5 hours" to side.fiveHour, "Week" to side.week)) {
      if (w == null) continue
      val pct = w.usedPercent.coerceIn(0.0, 100.0)
      val reset = w.resetsAt?.takeIf { it > System.currentTimeMillis() }?.let { " · resets ${resetTime(it)}" } ?: ""
      T("$name: ${pct.toInt()}% used$reset", 12, color = P.ink3)
      Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(P.select)) {
        Box(Modifier.fillMaxWidth((pct / 100).toFloat()).height(4.dp).clip(RoundedCornerShape(2.dp)).background(if (pct >= 90) P.red else P.accent))
      }
    }
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ModelsPage(s: UserSettings, save: (JsonObject) -> Unit) {
  var models by remember { mutableStateOf<Map<String, List<ModelOption>>>(emptyMap()) }
  var pick by remember { mutableStateOf<Pair<String, String>?>(null) }
  var limits by remember { mutableStateOf<Map<String, SideLimits>?>(null) }
  LaunchedEffect(Unit) { models = try { Net.get("/api/models") } catch (_: Exception) { emptyMap() } }
  LaunchedEffect(Unit) {
    while (true) {
      limits = try { Net.get("/api/limits") } catch (_: Exception) { limits }
      delay(60_000)
    }
  }
  // The two subscriptions; OpenCode stays pickable per chat for its free models, but not as the default.
  val engines = listOf("claude" to "Claude", "codex" to "ChatGPT")
  val slots = listOf(Triple("defaults", "Chats", "New chats start on this."), Triple("homeModel", "Home", "Home asks and the 3am rebuild."), Triple("helperModel", "Helper", "Titles, summaries, small jobs."))
  fun current(slot: String) = when (slot) { "homeModel" -> s.homeModel; "helperModel" -> s.helperModel; else -> s.defaults }
  fun label(engine: String, id: String) = models[engine]?.firstOrNull { it.id == id }?.label ?: id
  Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
    SectionBlock("Usage left") {
      Dim("What each subscription has used, as it last reported. When one runs out, its chats carry on with the other.")
      limits?.let { l -> for (k in listOf("claude", "codex")) l[k]?.let { Meter(it) } } ?: Dim("Loading…")
    }
    SectionBlock("Auto routing") {
      ToggleRow(
        "Start new chats on Auto",
        "A quick judge reads the first messages and picks the model and effort for the work, on whichever subscription has more left; pictures and long documents go to ChatGPT. Home takes Sonnet or GPT 6.2 Sol. Pick a model in a chat to override it.",
        on = s.auto,
      ) { save(obj("auto", JsonPrimitive(it))) }
    }
    SectionBlock("Default engine") { Segments(engines, s.defaultEngine) { save(obj("defaultEngine", JsonPrimitive(it))) } }
    for ((slot, title, hint) in slots) SectionBlock(title) {
      Dim(hint)
      Column {
        for ((engine, name) in engines) Column(Modifier.fillMaxWidth().hairline(P.rule).tap { pick = slot to engine }.padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
          val used = s.defaultEngine == engine
          T(name + if (used) " · in use" else " · used only when the default engine is $name", 12, color = P.ink3)
          T(label(engine, current(slot)[engine] ?: ""), 16, color = if (used) P.ink else P.ink3)
        }
      }
    }
    SectionBlock("Compact long chats") {
      Dim("When a chat fills this much of what the model can hold, its earlier messages become a summary so it can keep going. The transcript and page stay as they are. You can also compact any chat from its menu.")
      Segments(listOf("70" to "70%", "80" to "80%", "90" to "90%", "0" to "Never"), s.compactAt.toString()) {
        save(obj("compactAt", JsonPrimitive(it.toInt())))
      }
    }
    SectionBlock("Dictation") {
      ToggleRow(
        "Tidy what you dictate",
        "The helper model drops ums and false starts, applies your spoken corrections and fixes names. Undo brings back your exact words. Off: a Tidy button instead.",
        on = s.dictationTidy,
      ) { save(obj("dictationTidy", JsonPrimitive(it))) }
    }
    SectionBlock("Reading aloud") {
      Dim("The voice for the speaker on replies, pages and notes. It runs on your Mac, so nothing is sent anywhere. Tap one to hear it.")
      Segments(listOf("emma" to "Emma", "george" to "George", "fable" to "Fable"), s.voice) { v ->
        val name = v.replaceFirstChar { it.uppercase() }
        com.example.lifeos.core.Reader.read(
          com.example.lifeos.core.ReadSource("voice:$v", "$name’s voice", "Hello, I’m $name. This is how I’ll read your replies, pages and notes.", voice = v),
        )
        save(obj("voice", JsonPrimitive(v)))
      }
    }
  }
  pick?.let { (slot, engine) ->
    ModalBottomSheet(onDismissRequest = { pick = null }, containerColor = P.surface) {
      LazyColumn(Modifier.fillMaxHeight(0.7f).padding(horizontal = 20.dp)) {
        items(models[engine].orEmpty()) { m ->
          val on = current(slot)[engine] == m.id
          Row(Modifier.fillMaxWidth().tap {
            pick = null
            save(obj(slot, Net.json.encodeToJsonElement(current(slot) + (engine to m.id))))
          }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            T(m.label, 16, color = if (on) P.accent else P.ink, modifier = Modifier.weight(1f))
            if (on) Icon(Icons.Outlined.Check, null, tint = P.accent)
          }
        }
      }
    }
  }
}

// Briefing

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BriefingPage(b: Briefing, save: (JsonObject) -> Unit) {
  val scope = rememberCoroutineScope()
  var weather by remember { mutableStateOf<Weather?>(null) }
  var topic by remember { mutableStateOf("") }
  suspend fun refresh() { weather = try { Net.get("/api/weather") } catch (_: Exception) { null } }
  LaunchedEffect(Unit) { refresh() }
  val commute = b.commute ?: Commute()
  fun put(next: Briefing) {
    save(obj("briefing", Net.json.encodeToJsonElement(next)))
    scope.launch { delay(800); refresh() }
  }
  Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
    val w = weather
    if (w?.now != null && w.today != null) T(
      "${w.now.temp.toInt()}° ${w.now.sky} now · ${w.today.min.toInt()}–${w.today.max.toInt()}° today${if (w.today.rain >= 40) " · ${w.today.rain}% rain" else ""}${w.place?.let { " · ${it.name.split(",")[0]}" } ?: ""}", 16,
    )
    PlaceField("Home", "Weather where you are most days.", b.home) { put(b.copy(home = it)) }
    PlaceField("Work", "Weather for the way back.", b.work) { put(b.copy(work = it)) }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Label("Work days")
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("S", "M", "T", "W", "T", "F", "S").forEachIndexed { i, d ->
          val on = b.commute?.days?.contains(i) == true
          Box(Modifier.size(38.dp).background(if (on) P.accent else P.tint, CircleShape).tap {
            val days = if (on) commute.days - i else (commute.days + i).sorted()
            put(b.copy(commute = commute.copy(days = days)))
          }, contentAlignment = Alignment.Center) { T(d, 14, FontWeight.Medium, color = if (on) P.onAccent else P.ink3) }
        }
      }
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        TimeField("Leave", commute.leave, Modifier.weight(1f)) { put(b.copy(commute = commute.copy(leave = it))) }
        TimeField("Back", commute.back, Modifier.weight(1f)) { put(b.copy(commute = commute.copy(back = it))) }
      }
    }
    MailAndCalendar()
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Label("News to watch")
      Dim("Companies, tickers, your line of work, places. Home mentions news only when it touches you.")
      if (b.news.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (n in b.news) Row(
          Modifier.background(P.tint, CircleShape).tap { put(b.copy(news = b.news - n)) }.padding(vertical = 6.dp, horizontal = 12.dp),
          verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
          T(n, 14, color = P.ink2)
          Icon(Icons.Outlined.Close, "Remove $n", tint = P.ink3, modifier = Modifier.size(12.dp))
        }
      }
      Field(topic, { topic = it }, "Add a topic") {
        val v = topic.trim()
        topic = ""
        if (v.isNotEmpty() && v !in b.news) put(b.copy(news = b.news + v))
      }
    }
  }
}

@Composable
private fun PlaceField(label: String, hint: String, place: Place?, pick: (Place?) -> Unit) {
  var editing by remember { mutableStateOf(false) }
  var q by remember { mutableStateOf("") }
  var hits by remember { mutableStateOf<List<Place>>(emptyList()) }
  var err by remember { mutableStateOf("") }
  LaunchedEffect(q) {
    if (q.trim().length < 3) { hits = emptyList(); return@LaunchedEffect }
    delay(500)
    try { hits = Net.get("/api/places", mapOf("q" to q)); err = if (hits.isEmpty()) "Nothing found. Try a postcode." else "" } catch (e: Exception) { err = e.message ?: "" }
  }
  Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Label(label)
        T(place?.name ?: hint, 13, color = P.ink3)
      }
      Pill(if (editing) "Cancel" else if (place == null) "Set" else "Change", PillKind.Plain, small = true) { editing = !editing; q = "" }
      if (place != null && !editing) Icon(Icons.Outlined.Close, "Clear $label", tint = P.ink3, modifier = Modifier.tap { pick(null) })
    }
    if (editing) {
      Field(q, { q = it }, "Town, street or postcode")
      for (h in hits) Row(Modifier.tap {
        pick(Place(h.name.split(", ").take(2).joinToString(", "), h.lat, h.lon)); editing = false; q = ""
      }.padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(Icons.Outlined.LocationOn, null, tint = P.ink3, modifier = Modifier.size(18.dp))
        T(h.name, 15, color = P.ink2)
      }
      if (err.isNotEmpty()) Dim(err)
    }
  }
}

@Composable
private fun TimeField(label: String, value: String, modifier: Modifier, save: (String) -> Unit) {
  var v by remember(value) { mutableStateOf(value) }
  val ok = Regex("([01]\\d|2[0-3]):[0-5]\\d").matches(v)
  Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
    T(label, 13, color = P.ink3)
    Field(v, { v = it }, "08:00", keyboard = KeyboardType.Number) { if (ok && v != value) save(v) }
    if (!ok) T("Like 08:00", 12, color = P.red)
  }
}

@Serializable private data class Accounts(val gmail: String? = null, val calendar: Boolean = false)

/** Gmail (app password) and Google Calendar (secret iCal address), read only. Each is tested before it's kept. */
@Composable
private fun MailAndCalendar() {
  val scope = rememberCoroutineScope()
  var st by remember { mutableStateOf<Accounts?>(null) }
  var user by remember { mutableStateOf("") }
  var pass by remember { mutableStateOf("") }
  var ical by remember { mutableStateOf("") }
  var busy by remember { mutableStateOf("") }
  var note by remember { mutableStateOf("") }
  LaunchedEffect(Unit) { st = try { Net.get("/api/accounts") } catch (_: Exception) { null } }
  fun put(what: String, body: JsonObject) {
    busy = what; note = ""
    scope.launch {
      try {
        st = Net.json.decodeFromString(Net.send("PUT", "/api/accounts", Net.rawBody(body.toString())))
        user = ""; pass = ""; ical = ""
      } catch (e: Exception) { note = e.message ?: "" }
      busy = ""
    }
  }
  Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
          Label("Gmail")
          T(st?.gmail?.let { "Reading $it (read only)." } ?: "Home reads what needs you. Needs an app password: Google Account › Security › 2-Step Verification › App passwords.", 13, color = P.ink3, line = 18)
        }
        if (st?.gmail != null) Pill("Remove", PillKind.Plain, small = true) { put("gmail", obj("gmail", JsonNull)) }
      }
      if (st != null && st?.gmail == null) {
        Field(user, { user = it }, "you@gmail.com", keyboard = KeyboardType.Email)
        Field(pass, { pass = it }, "App password (16 letters)", secure = true)
        Pill(if (busy == "gmail") "Checking…" else "Connect Gmail", PillKind.Soft, small = true, enabled = busy.isEmpty() && user.isNotEmpty() && pass.isNotEmpty()) {
          put("gmail", obj("gmail", buildJsonObject { put("user", user); put("pass", pass) }))
        }
      }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
          Label("Calendar")
          T(if (st?.calendar == true) "Connected (read only)." else "Today’s events on Home. Google Calendar › Settings › your calendar › “Secret address in iCal format”.", 13, color = P.ink3, line = 18)
        }
        if (st?.calendar == true) Pill("Remove", PillKind.Plain, small = true) { put("ical", obj("ical", JsonNull)) }
      }
      if (st != null && st?.calendar == false) {
        Field(ical, { ical = it }, "https://calendar.google.com/calendar/ical/…/basic.ics", keyboard = KeyboardType.Uri)
        Pill(if (busy == "ical") "Checking…" else "Connect calendar", PillKind.Soft, small = true, enabled = busy.isEmpty() && ical.isNotEmpty()) {
          put("ical", obj("ical", JsonPrimitive(ical)))
        }
      }
    }
    if (note.isNotEmpty()) Dim(note, P.red)
  }
}

// Apps

@Serializable private data class Account(val id: String, val name: String, val email: String? = null)
@Serializable private data class AppStatus(
  val id: String, val name: String, val about: String = "", val multi: Boolean = false, val builtin: Boolean = false,
  val active: String? = null, val accounts: List<Account> = emptyList(),
)
@Serializable private data class Started(val url: String, val code: String)
@Serializable private data class Check(val status: String)

@Composable
private fun AppsPage() {
  var apps by remember { mutableStateOf<List<AppStatus>>(emptyList()) }
  var error by remember { mutableStateOf<String?>(null) }
  val scope = rememberCoroutineScope()
  suspend fun load() { try { apps = Net.get("/api/apps") } catch (e: Exception) { error = e.message } }
  LaunchedEffect(Unit) { load() }
  Column(verticalArrangement = Arrangement.spacedBy(24.dp)) {
    for (a in apps.filter { !it.builtin }) AppRow(a) { scope.launch { load() } }
    error?.let { Dim(it, P.red) }
  }
}

@Composable
private fun AppRow(app: AppStatus, refresh: () -> Unit) {
  val ctx = LocalContext.current
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf(false) }
  var note by remember { mutableStateOf("") }
  Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Row { T(app.name, 16, FontWeight.SemiBold, modifier = Modifier.weight(1f)); if (app.accounts.isEmpty()) Dim("Not connected") }
    Dim(app.about)
    for (a in app.accounts) {
      val on = a.id == app.active
      Row(Modifier.fillMaxWidth().hairline(P.rule).padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.weight(1f).tap(!on) { scope.launch { try { Net.fire("POST", "/api/apps/${app.id}/accounts/${a.id}/use") } catch (_: Exception) {}; refresh() } }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          Icon(if (on) Icons.Outlined.RadioButtonChecked else Icons.Outlined.RadioButtonUnchecked, null, tint = if (on) P.accent else P.ink4)
          Column { T(a.name, 15); a.email?.let { Dim(it) } }
        }
        T("Disconnect", 14, FontWeight.SemiBold, color = P.red, modifier = Modifier.tap {
          scope.launch { try { Net.fire("DELETE", "/api/apps/${app.id}/accounts/${a.id}") } catch (e: Exception) { note = e.message ?: "" }; refresh() }
        })
      }
    }
    if (app.accounts.isEmpty() || app.multi) {
      Pill(if (busy) "Waiting…" else if (app.accounts.isEmpty()) "Connect" else "Connect another account", if (app.accounts.isEmpty()) PillKind.Primary else PillKind.Outline, small = true, enabled = !busy) {
        busy = true; note = ""
        scope.launch {
          try {
            val s: Started = Net.call("POST", "/api/apps/${app.id}/connect", Empty())
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(s.url)))
            note = "Allow LifeOS in ${app.name}, signed in as the account you want."
            val until = System.currentTimeMillis() + 600_000
            while (System.currentTimeMillis() < until) {
              delay(2500)
              val r: Check = Net.call("POST", "/api/apps/${app.id}/connect/${s.code}", Empty())
              if (r.status == "pending") continue
              note = when (r.status) { "allowed" -> "Connected."; "denied" -> "Not allowed."; else -> "The link ran out. Try again." }
              break
            }
          } catch (e: Exception) { note = e.message ?: "" }
          busy = false
          refresh()
        }
      }
    }
    if (note.isNotEmpty()) Dim(note)
  }
}

// Browsers

@Composable
private fun BrowsersPage(b: Browsers, save: (JsonObject) -> Unit) {
  val router = LocalRouter.current
  var status by remember { mutableStateOf<Browsers?>(null) }
  LaunchedEffect(Unit) { status = try { Net.get("/api/browsers") } catch (_: Exception) { null } }
  Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
    ToggleRow(
      "Mac browser", "The Mac's own Chrome. Sign in to a site there once and agents use it from then on. Works whatever phone you're on, app open or not.",
      status?.let { if (it.mac) "Running" else "Not running: start the agents' Chrome on the Mac" }, b.mac,
    ) { save(obj("browsers", Net.json.encodeToJsonElement(b.copy(mac = it)))) }
    Pill("Open the Mac browser", PillKind.Soft, Icons.Outlined.Language, small = true) { router.push(Route.MacBrowser()) }
    ToggleRow(
      "Phone browser", "This app's agent tab, on the phone itself. Hands you logins and payments there.",
      status?.let { if (it.phone) "Phone connected" else "Phone not connected right now" }, b.phone,
    ) { save(obj("browsers", Net.json.encodeToJsonElement(b.copy(phone = it)))) }
    Dim("With both on, agents use the Mac browser for sites it's signed in to and the phone when the task needs your phone.")
  }
}

// Notebooks and blocks

@Serializable private data class LibBlock(val name: String, val about: String? = null, val keptBy: String = "")

@Composable
private fun NotebooksPage(backstop: Boolean, admin: Boolean, save: (JsonObject) -> Unit) {
  val scope = rememberCoroutineScope()
  var blocks by remember { mutableStateOf<List<LibBlock>?>(null) }
  LaunchedEffect(Unit) { blocks = try { Net.get("/api/blocks") } catch (_: Exception) { null } }
  Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
    SectionBlock("Notebooks") {
      ToggleRow("File what chats missed", "A few minutes after a chat goes quiet, a small model reads the new turns and adds anything worth keeping to your notebooks. The chat says what it filed.", on = backstop) {
        save(obj("backstop", JsonPrimitive(it)))
      }
    }
    SectionBlock("Block library") {
      if (blocks?.isEmpty() == true) Dim("None yet. When an agent builds a block for a chat, “Keep this block” under it adds it here.")
      Column {
        for (bl in blocks.orEmpty()) Row(Modifier.fillMaxWidth().hairline(P.rule).padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
          Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(bl.name, 14, family = Fonts.mono)
            T(listOfNotNull(bl.about, "kept by ${bl.keptBy}").joinToString(" · "), 13, color = P.ink3)
          }
          if (admin) Icon(Icons.Outlined.Delete, "Remove ${bl.name}", tint = P.ink3, modifier = Modifier.tap {
            scope.launch { try { blocks = Net.json.decodeFromString(Net.send("DELETE", "/api/blocks/${Uri.encode(bl.name)}")) } catch (_: Exception) {} }
          })
        }
      }
    }
  }
}

// People and devices

@Serializable private data class Device(val id: String, val label: String, val createdAt: String = "", val lastUsed: String? = null, val current: Boolean = false, val certificate: Boolean? = null)
@Serializable private data class PersonView(val id: String, val name: String, val admin: Boolean = false, val shell: Boolean? = null, val devices: List<Device> = emptyList())
@Serializable private data class CodeRes(val code: String)
@Serializable private data class AddBody(val name: String, val shell: Boolean)
@Serializable private data class Added(val person: Person, val code: String)

@Composable
private fun PeoplePage(me: Person) {
  val scope = rememberCoroutineScope()
  var people by remember { mutableStateOf<List<PersonView>>(emptyList()) }
  var name by remember { mutableStateOf("") }
  var shell by remember { mutableStateOf(false) }
  var note by remember { mutableStateOf("") }
  var code by remember { mutableStateOf<Pair<String, String>?>(null) }
  var enrol by remember { mutableStateOf<EnrolLink?>(null) }
  suspend fun load() { try { people = Net.get("/api/people") } catch (e: Exception) { note = e.message ?: "" } }
  LaunchedEffect(Unit) { load() }
  fun invite(p: PersonView) = scope.launch { try { code = p.name to Net.call<Empty, CodeRes>("POST", "/api/people/${p.id}/invite", Empty()).code } catch (e: Exception) { note = e.message ?: "" } }
  fun qrFor(p: PersonView) = scope.launch { try { enrol = Net.call("POST", "/api/people/${p.id}/enrol", Empty()) } catch (e: Exception) { note = e.message ?: "" } }
  Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
    code?.let { (who, c) ->
      CardBox(hot = true) {
        Row { T("Sign-in code for $who", 17, FontWeight.Bold, modifier = Modifier.weight(1f)); Icon(Icons.Outlined.Close, "Close", tint = P.ink3, modifier = Modifier.tap { code = null }) }
        T(if (c.length == 6) "${c.take(3)} ${c.takeLast(3)}" else c, 34, family = Fonts.mono, tracking = 4.0)
        Dim("On the new device, enter this code in LifeOS. It works once, for 30 minutes. For a phone, Add a phone (a QR code) is easier.")
      }
    }
    SectionBlock("Your devices") {
      for (p in people.filter { it.id == me.id }) PersonCard(p, true, me.admin, { invite(p) }, { qrFor(p) }) { scope.launch { load() } }
    }
    if (me.admin) SectionBlock("People") {
      Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (p in people.filter { it.id != me.id }) PersonCard(p, false, true, { invite(p) }, { qrFor(p) }) { scope.launch { load() } }
        CardBox {
          T("Add someone", 17, FontWeight.Bold)
          Field(name, { name = it }, "Their name")
          ToggleRow("Shell access (commands and code)", on = shell) { shell = it }
          Pill("Add and get a sign-in code", small = true, enabled = name.isNotBlank()) {
            scope.launch {
              try {
                val r: Added = Net.call("POST", "/api/people", AddBody(name.trim(), shell))
                code = r.person.name to r.code; name = ""; shell = false; load()
              } catch (e: Exception) { note = e.message ?: "" }
            }
          }
        }
      }
    }
    if (note.isNotEmpty()) Dim(note, P.red)
  }
  enrol?.let { AddDeviceSheet(it) { enrol = null } }
}

@Composable
private fun PersonCard(p: PersonView, me: Boolean, admin: Boolean, onCode: () -> Unit, onEnrol: () -> Unit, refresh: () -> Unit) {
  val scope = rememberCoroutineScope()
  var err by remember { mutableStateOf("") }
  fun change(key: String, v: Boolean) = scope.launch {
    try { Net.send("PATCH", "/api/people/${p.id}", Net.rawBody(obj(key, JsonPrimitive(v)).toString())); refresh() } catch (e: Exception) { err = e.message ?: "" }
  }
  fun signOut(d: String) = scope.launch {
    try { Net.fire("DELETE", "/api/people/${p.id}/devices/$d"); refresh() } catch (e: Exception) { err = e.message ?: "" }
  }
  fun when_(iso: String) = ago(iso).let { if (it == "now") "just now" else "$it ago" }
  CardBox {
    T(p.name + (if (me) " · you" else "") + (if (p.admin) " · owner" else ""), 17, FontWeight.Bold)
    if (admin) {
      ToggleRow("Shell access", on = p.shell == true) { change("shell", it) }
      if (!me) ToggleRow("Owner (manages people and access)", on = p.admin) { change("admin", it) }
    }
    T(if (p.devices.isEmpty()) "Not signed in anywhere yet" else "Signed in on ${p.devices.size} device${if (p.devices.size > 1) "s" else ""}", 13, color = P.ink3)
    for (d in p.devices) Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f)) {
        T(d.label + (if (d.current) " · this one" else "") + (if (d.certificate == true) " · works outside home" else ""), 15, FontWeight.Medium, color = P.ink2)
        T(d.lastUsed?.let { "Last used ${when_(it)}" } ?: "Added ${when_(d.createdAt)}", 12, color = P.ink4)
      }
      if (!d.current) Icon(Icons.AutoMirrored.Outlined.Logout, "Sign out ${d.label}", tint = P.ink3, modifier = Modifier.tap { signOut(d.id) })
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Pill("Add a phone (QR)", PillKind.Soft, Icons.Outlined.QrCode, small = true, onClick = onEnrol)
      Pill("Sign-in code", PillKind.Plain, small = true, onClick = onCode)
    }
    if (p.devices.any { !it.current } && (admin || me)) Pill("Sign out everywhere else", PillKind.Plain, small = true) {
      p.devices.filter { !it.current }.forEach { signOut(it.id) }
    }
    if (err.isNotEmpty()) Dim(err, P.red)
  }
}
