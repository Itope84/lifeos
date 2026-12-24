package com.example.lifeos.core

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/**
 * The live state the screens read: what /api/events pushes (items, streamed text, busy flags, approvals) plus the
 * lists fetched when they change. Mirrors Store.swift and apps/app/src/lib/live.ts.
 */
class Store(private val session: Session, private val scope: CoroutineScope) {
  var connected by mutableStateOf(false)
  var chats by mutableStateOf<List<ChatSummary>>(emptyList())
  val items = mutableStateMapOf<String, List<ChatItem>>()
  /** chatId → itemId → text so far. */
  val streaming = mutableStateMapOf<String, Map<String, String>>()
  val busy = mutableStateMapOf<String, Boolean>()
  val approvals = mutableStateListOf<Approval>()
  var listVersion by mutableIntStateOf(0)
  var homeVersion by mutableIntStateOf(0)
  var notebooksVersion by mutableIntStateOf(0)
  /** Bumped when a view is made, changed, kept or removed. */
  var viewsVersion by mutableIntStateOf(0)
  /** Bumped when a view's picture was taken. */
  var viewPictures by mutableIntStateOf(0)
  var gallery by mutableStateOf<ViewGallery?>(null)
  /** What the agent making a view has done so far, by view. */
  val viewSteps = mutableStateMapOf<String, List<String>>()
  var error by mutableStateOf<String?>(null)
  /** Settings › Dictation: dictated words are tidied by the helper model (else the box shows a Tidy button). */
  var dictationTidy by mutableStateOf(true)

  private var loop: Job? = null

  /** Whether the app is in front: the stream is closed in the background so the server notifies instead. */
  var active = true
    set(v) {
      if (v != field) { field = v; restart() }
    }

  fun start() {
    restart()
    scope.launch { refreshChats() }
  }

  private fun restart() {
    loop?.cancel()
    connected = false
    if (!active) return
    loop = scope.launch {
      var wait = 1000L
      while (isActive) {
        try {
          connected = true
          wait = 1000L
          resync()
          Net.events("/api/events").collect { data ->
            try { apply(Net.json.decodeFromString<ServerEvent>(data)) } catch (_: Exception) {}
            // A live block on screen is a web page with no live link of its own: it's told (Markdown.kt).
            if (data.contains("\"block.changed\"")) blockChanges.tryEmit(data)
          }
        } catch (e: NetError) {
          if (e.signedOut) { session.signOut(); return@launch }
        } catch (e: kotlinx.coroutines.CancellationException) {
          throw e
        } catch (_: Exception) {}
        connected = false
        delay(wait)
        wait = (wait * 2).coerceAtMost(15_000L)
      }
    }
  }

  /** After a (re)connect: anything missed while away. */
  private suspend fun resync() {
    listVersion++; homeVersion++; notebooksVersion++; viewsVersion++
    scope.launch { refreshViews() }
    try { dictationTidy = Net.get<Me>("/api/me").settings.dictationTidy } catch (_: Exception) {}
    try {
      val list: List<Approval> = Net.get("/api/approvals")
      approvals.clear(); approvals.addAll(list)
    } catch (_: Exception) {}
  }

  val blockChanges = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 16)

  fun apply(e: ServerEvent) {
    when (e.type) {
      "chats.changed" -> { listVersion++; scope.launch { refreshChats() } }
      "home.changed" -> homeVersion++
      "notebooks.changed" -> notebooksVersion++
      "views.changed" -> { viewsVersion++; scope.launch { refreshViews() } }
      "view.step" -> {
        val id = e.viewId ?: return
        val step = e.step ?: return
        val had = viewSteps[id].orEmpty()
        if (had.lastOrNull() != step) viewSteps[id] = (had + step).takeLast(20)
      }
      "chat.busy" -> {
        val id = e.chatId ?: return
        val b = e.busy == true
        busy[id] = b
        if (!b) streaming[id] = emptyMap()
        chats = chats.map { if (it.id == id) it.copy(busy = b) else it }
      }
      "chat.item" -> {
        val id = e.chatId ?: return
        val item = e.item ?: return
        streaming[id]?.let { streaming[id] = it - item.id }
        val list = items[id].orEmpty()
        items[id] = if (list.any { it.id == item.id }) list.map { if (it.id == item.id) item else it } else list + item
      }
      "chat.delta" -> {
        val id = e.chatId ?: return
        val itemId = e.itemId ?: return
        val now = streaming[id].orEmpty()
        streaming[id] = now + (itemId to (now[itemId].orEmpty() + (e.text ?: "")))
      }
      "approval" -> {
        val a = e.approval ?: return
        approvals.removeAll { it.id == a.id }
        approvals.add(a)
      }
      "approval.done" -> approvals.removeAll { it.id == e.id }
    }
  }

  suspend fun refreshChats() {
    try {
      chats = Net.get("/api/chats")
      error = null
    } catch (e: Exception) {
      error = e.message
    }
  }

  /** The views, and (from the ones used most) the shortcuts under the app's icon. */
  suspend fun refreshViews() {
    if (gallery == null) gallery = ViewCache.read(session.app, "_", "gallery.json")
    val g = try { Net.get<ViewGallery>("/api/views") } catch (_: Exception) { return }
    gallery = g
    ViewCache.write(session.app, "_", "gallery.json", g)
    ViewCache.prune(session.app, g.views.map { it.id }.toSet())
    for (v in g.views) if (!v.building) viewSteps.remove(v.id)
    ViewShortcuts.set(session.app, g.views)
  }

  /** One was just closed: its dot and order may have changed. */
  fun seenView() { scope.launch { refreshViews() } }

  @Serializable private data class MakeView(val ask: String, val files: List<String>)

  suspend fun makeView(ask: String, files: List<String>): ViewLook =
    Net.call<MakeView, ViewLook>("POST", "/api/views", MakeView(ask, files)).also { refreshViews() }

  suspend fun addStarter(id: String): ViewLook =
    Net.json.decodeFromString<ViewLook>(Net.send("POST", "/api/views/starters/$id")).also { refreshViews() }

  suspend fun dropView(id: String) {
    Net.fire("DELETE", "/api/views/$id")
    ViewCache.forget(session.app, id)
    refreshViews()
  }

  suspend fun loadChat(id: String): ChatSummary {
    val d: ChatDetail = Net.get("/api/chats/$id")
    items[id] = d.items
    busy[id] = d.busy
    approvals.removeAll { it.chatId == id }
    approvals.addAll(d.approvals)
    return d.chat
  }

  @Serializable private data class Message(val text: String, val files: List<String>)
  @Serializable private data class Decision(val decision: String)
  @Serializable private data class NewChat(
    val text: String, val kind: String? = null, val files: List<String> = emptyList(), val cwd: String? = null,
    val engine: String? = null, val model: String? = null, val auto: Boolean? = null,
  )
  @Serializable private data class Made(val id: String)

  suspend fun send(chatId: String, text: String, files: List<String>) =
    Net.fire("POST", "/api/chats/$chatId/messages", Message(text, files))

  suspend fun stop(chatId: String) {
    try { Net.fire("POST", "/api/chats/$chatId/stop") } catch (_: Exception) {}
  }

  suspend fun decide(a: Approval, decision: String) {
    Net.fire("POST", "/api/approvals/${a.id}", Decision(decision))
    approvals.removeAll { it.id == a.id }
  }

  /** With no engine, model or auto, the settings decide. */
  suspend fun newChat(
    text: String, kind: String? = null, files: List<String> = emptyList(), cwd: String? = null,
    engine: String? = null, model: String? = null, auto: Boolean? = null,
  ): String {
    val made: Made = Net.call("POST", "/api/chats", NewChat(text, kind, files, cwd, engine, model, auto))
    refreshChats()
    return made.id
  }
}
