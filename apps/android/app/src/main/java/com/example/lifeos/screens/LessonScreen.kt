package com.example.lifeos.screens

import androidx.compose.material.icons.outlined.Folder
import android.media.MediaPlayer
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.DoneAll
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Forward10
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Replay10
import androidx.compose.material.icons.outlined.Undo
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import com.example.lifeos.core.ChatSummary
import com.example.lifeos.core.Course
import com.example.lifeos.core.Net
import com.example.lifeos.core.PageData
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.LocalPageEdit
import com.example.lifeos.ui.LocalRead
import com.example.lifeos.ui.PageEditor
import com.example.lifeos.ui.SectionEditor
import com.example.lifeos.ui.Markdown
import com.example.lifeos.ui.P
import com.example.lifeos.ui.ReadButton
import com.example.lifeos.core.ReadSource
import com.example.lifeos.core.Reader
import androidx.compose.foundation.layout.offset
import com.example.lifeos.ui.Screen
import com.example.lifeos.ui.T
import com.example.lifeos.ui.TitleText
import com.example.lifeos.ui.TopBar
import com.example.lifeos.ui.tap
import okhttp3.Request
import java.io.File

@Serializable private data class Done(val chaptersDone: List<Int>)
@Serializable private data class Msg(val text: String, val files: List<String> = emptyList())

/** A Learn topic: the lesson (or a course, chapter by chapter), its other pages, and its audio. */
@Composable
fun LessonScreen(chatId: String, chat: ChatSummary, first: PageData) {
  val router = LocalRouter.current
  val store = LocalStore.current
  var name by remember { mutableStateOf(first.name ?: "page.md") }
  var page by remember { mutableStateOf(first) }
  var editing by remember { mutableStateOf(false) }
  var section by remember { mutableStateOf<Pair<String, Int>?>(null) }
  // Bumped after your own edit, to fetch the page again.
  var reloads by remember { mutableIntStateOf(0) }
  LaunchedEffect(name, store.busy[chatId], reloads) {
    page = try { Net.get("/api/chats/$chatId/page", mapOf("name" to name)) } catch (_: Exception) { page }
  }
  val learn = page.learn
  val course = page.course
  val busy = store.busy[chatId] == true
  Screen(bar = {
    TopBar("Learning", onBack = { router.back() }) {
      // A course has a speaker in each chapter instead.
      if (course == null) page.text?.takeIf { it.isNotBlank() }?.let {
        ReadButton(pageSource(chatId, chat.title, page.name, it), 22)
      }
      PageMenu(chatId, chat, course = course != null, editing = if (course == null) editing else null) { editing = it }
    }
  }) {
    if (busy) item {
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.AutoAwesome, null, tint = P.accent, modifier = Modifier.size(18.dp))
        T("The agent is working; the page updates when it's done.", 14, color = P.ink3)
      }
    }
    if (editing && course == null) item {
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Edit, null, tint = P.accent, modifier = Modifier.size(18.dp))
        T("Edit mode: tap a pencil to change that section.", 14, color = P.ink3, modifier = Modifier.weight(1f))
        T("Done", 14, color = P.accent, modifier = Modifier.tap { editing = false }.padding(6.dp))
      }
    }
    item { TitleText(chat.title) }
    if (learn?.goal != null && page.name == "page.md") item { T(learn.goal, 16, color = P.ink3, line = 24) }
    if (page.pages.size > 1) item {
      Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (p in page.pages) {
          val on = p == page.name
          T(
            if (p == "page.md") "Lesson" else p.removePrefix("pages/").removeSuffix(".md"), 14, FontWeight.Medium, color = if (on) P.ink else P.ink3,
            modifier = Modifier.background(if (on) P.select else P.tint, CircleShape).tap { name = p }.padding(vertical = 6.dp, horizontal = 14.dp),
          )
        }
      }
    }
    if (course == null) {
      learn?.audio?.firstOrNull()?.let { a -> item { Listen(chatId, a) } }
      if (page.name == "page.md" && !learn?.gaps.isNullOrEmpty()) item {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          for (g in learn!!.gaps!!) T(g, 13, color = P.ink2, modifier = Modifier.background(P.tint, CircleShape).padding(vertical = 5.dp, horizontal = 12.dp))
        }
      }
      item {
        page.text?.let {
          CompositionLocalProvider(
            LocalPageEdit provides PageEditor(chatId, name, editing, { reloads++ }, { h, n -> section = h to n }),
            LocalRead provides pageSource(chatId, chat.title, page.name, it),
          ) {
            Markdown(stripTitle(it), chatId)
          }
        } ?: Dim("No page yet. Ask for one in the chat.")
      }
    } else {
      item { CourseView(chatId, course, page, busy) }
    }
  }
  section?.let { (h, n) -> SectionEditor(chatId, name, h, n, onClose = { section = null }, onSaved = { reloads++ }) }
}

/** A course: intro, the outline as a checklist, each chapter folding away once done, and Next chapter. */
@Composable
private fun CourseView(chatId: String, course: Course, page: PageData, busy: Boolean) {
  val store = LocalStore.current
  val scope = rememberCoroutineScope()
  var finished by remember(page.learn?.chaptersDone) { mutableStateOf(page.learn?.chaptersDone.orEmpty().toSet()) }
  val open = remember { mutableStateMapOf<Int, Boolean>() }
  val built = course.chapters.map { it.n }.toSet()
  val current = course.chapters.firstOrNull { it.n !in finished }?.n
  val audio = page.learn?.audio.orEmpty()
  /** A part of the course to read aloud: each is its own, as a chapter is. */
  fun part(key: String, title: String, text: String) = ReadSource("page:$chatId/$key", title, text, "lifeos://chat/$chatId")
  fun toggle(n: Int) {
    finished = if (n in finished) finished - n else finished + n
    open[n] = n !in finished
    scope.launch { try { Net.fire("PATCH", "/api/chats/$chatId/learn", Done(finished.sorted())) } catch (_: Exception) {} }
  }
  Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
    if (course.intro.isNotBlank()) CompositionLocalProvider(LocalRead provides part("intro", "Introduction", course.intro)) { Markdown(stripTitle(course.intro.trim()), chatId) }
    Column(
      Modifier.fillMaxWidth().border(1.dp, P.border, RoundedCornerShape(14.dp)).padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      T("Course · ${finished.size} of ${course.outline.size} chapters done", 13, FontWeight.SemiBold, color = P.ink3)
      for (o in course.outline) {
        val done = o.n in finished
        val isBuilt = o.n in built
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          Icon(if (done) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked, null, tint = if (done) P.accent else if (isBuilt) P.ink2 else P.ink4, modifier = Modifier.size(18.dp))
          Column(Modifier.weight(1f)) {
            T("${o.n}. ${o.title}", 15, FontWeight.Medium, color = if (isBuilt) P.ink else P.ink3)
            o.about?.let { T(it, 13, color = P.ink4, line = 18) }
          }
        }
      }
    }
    for (ch in course.chapters) {
      val done = ch.n in finished
      val isOpen = open[ch.n] ?: (ch.n == current)
      Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.tap { open[ch.n] = !isOpen }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          Icon(if (isOpen) Icons.Outlined.ExpandMore else Icons.Outlined.ChevronRight, null, tint = P.ink3, modifier = Modifier.size(20.dp))
          T("Chapter ${ch.n}: ${ch.title}", 18, FontWeight.Bold, color = if (done) P.ink3 else P.ink, modifier = Modifier.weight(1f))
          if (done) Icon(Icons.Outlined.CheckCircle, "Done", tint = P.accent, modifier = Modifier.size(18.dp))
        }
        if (isOpen) {
          val source = part("chapter-${ch.n}", "Chapter ${ch.n}: ${ch.title}", ch.body)
          val own = audio.firstOrNull { it.startsWith("ch${ch.n.toString().padStart(2, '0')}-") }
          if (own != null) Listen(chatId, own)
          else ReadButton(source, label = "Read this chapter", modifier = Modifier.offset(x = (-9).dp))
          CompositionLocalProvider(LocalRead provides source) { Markdown(ch.body, chatId) }
          Row(
            Modifier.border(1.dp, P.border, CircleShape).tap { toggle(ch.n) }.padding(vertical = 9.dp, horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Icon(if (done) Icons.Outlined.Undo else Icons.Outlined.DoneAll, null, tint = P.ink2, modifier = Modifier.size(16.dp))
            T(if (done) "Not done yet" else "Done with chapter ${ch.n}", 14, FontWeight.Medium, color = P.ink2)
          }
        }
      }
    }
    if (course.rest.isNotBlank()) CompositionLocalProvider(LocalRead provides part("rest", "After the chapters", course.rest)) { Markdown(course.rest, chatId) }
    val next = page.next
    if (next != null) {
      Row(
        Modifier.background(P.accent.copy(alpha = if (busy) 0.6f else 1f), CircleShape).tap(!busy) {
          scope.launch {
            try {
              store.send(chatId, "Build the next chapter: Chapter ${next.n}, ${next.title}. Add it to page.md after Chapter ${next.n - 1}; leave the earlier chapters as they are.", emptyList())
            } catch (_: Exception) {}
          }
        }.padding(vertical = 12.dp, horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(Icons.Outlined.AutoAwesome, null, tint = P.onAccent, modifier = Modifier.size(18.dp))
        T(if (busy) "The agent is working…" else "Next chapter: ${next.title}", 15, FontWeight.SemiBold, color = P.onAccent)
      }
    } else Dim("That's the whole course.")
  }
}

/**
 * The lesson's audio: play, pause, skip, and where you are. Downloaded first through the app's own connection (so
 * it works outside home with the certificate), then played from the phone.
 */
@Composable
fun Listen(chatId: String, file: String) {
  val ctx = LocalContext.current
  val scope = rememberCoroutineScope()
  var player by remember { mutableStateOf<MediaPlayer?>(null) }
  var loading by remember { mutableStateOf(false) }
  var playing by remember { mutableStateOf(false) }
  var at by remember { mutableFloatStateOf(0f) }
  var len by remember { mutableFloatStateOf(0f) }
  var error by remember { mutableStateOf<String?>(null) }
  DisposableEffect(file) { onDispose { player?.release(); player = null } }
  LaunchedEffect(playing) {
    while (playing) { player?.let { at = it.currentPosition / 1000f; len = it.duration / 1000f }; delay(500) }
  }
  // One thing talks at a time.
  val reading = Reader.source != null
  LaunchedEffect(reading) { if (reading && playing) { player?.pause(); playing = false } }
  fun toggle() {
    if (!playing) Reader.close()
    val p = player
    if (p != null) { if (p.isPlaying) { p.pause(); playing = false } else { p.start(); playing = true }; return }
    loading = true
    scope.launch {
      try {
        val local = File(ctx.cacheDir, "listen-$chatId-${file.replace('/', '_')}")
        if (!local.exists()) withContext(Dispatchers.IO) {
          val req = Request.Builder().url(Net.url("/api/chats/$chatId/file/attachments/$file")).header("Authorization", "Bearer ${Net.token()}").build()
          Net.http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw Exception("Couldn't load the audio (${r.code}).")
            local.outputStream().use { out -> r.body!!.byteStream().copyTo(out) }
          }
        }
        val mp = MediaPlayer()
        mp.setDataSource(local.path)
        mp.setOnCompletionListener { playing = false }
        mp.prepare()
        mp.start()
        player = mp
        len = mp.duration / 1000f
        playing = true
      } catch (e: Exception) { error = e.message }
      loading = false
    }
  }
  fun mmss(s: Float) = "%d:%02d".format(s.toInt() / 60, s.toInt() % 60)
  Column(
    Modifier.fillMaxWidth().background(P.tint, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
      Box(Modifier.size(40.dp).background(P.accent, CircleShape).tap(!loading) { toggle() }, contentAlignment = Alignment.Center) {
        if (loading) CircularProgressIndicator(Modifier.size(18.dp), color = P.onAccent, strokeWidth = 2.dp)
        else Icon(if (playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow, if (playing) "Pause" else "Listen", tint = P.onAccent)
      }
      Icon(Icons.Outlined.Replay10, "Back 10 seconds", tint = P.ink3, modifier = Modifier.tap { player?.let { it.seekTo((it.currentPosition - 10_000).coerceAtLeast(0)) } })
      Icon(Icons.Outlined.Forward10, "Forward 30 seconds", tint = P.ink3, modifier = Modifier.tap { player?.let { it.seekTo(it.currentPosition + 30_000) } })
      T(if (len > 0) "${mmss(at)} / ${mmss(len)}" else "Listen", 14, color = P.ink3)
    }
    if (len > 0) LinearProgressIndicator({ (at / len).coerceIn(0f, 1f) }, Modifier.fillMaxWidth(), color = P.accent, trackColor = P.select)
    error?.let { Dim(it, P.red) }
  }
}
