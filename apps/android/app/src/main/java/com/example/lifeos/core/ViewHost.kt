package com.example.lifeos.core

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import java.io.ByteArrayInputStream
import java.net.URLEncoder
import java.time.Instant
import java.util.UUID

private val EMPTY = JsonObject(emptyMap())
private val JsonElement?.obj get() = this as? JsonObject
private val JsonElement?.str get() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
private val JsonElement?.strings get() = (this as? JsonArray)?.mapNotNull { it.str }.orEmpty()

/**
 * Runs one view: the sealed page on one side, LifeOS on the other (ViewHost.swift). The page names a read or an action
 * from its recipe; this asks the server, shows confirmations in LifeOS's own sheet, and hands the answer back. The page
 * itself can reach nothing: no network, no other page, no files.
 */
@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
class ViewHost(val id: String, private val store: Store, private val act: Activity, dark: Boolean) {
  companion object {
    /** Outlives the screen, so closing straight after setting something still saves it. */
    private val saver = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  }

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

  var detail by mutableStateOf<ViewDetail?>(null)
    private set
  /** Trying the waiting version (nothing it does is sent). */
  var trying by mutableStateOf(false)
    private set
  var error by mutableStateOf<String?>(null)
    private set
  /** The page has drawn itself at least once. */
  var drawn by mutableStateOf(false)
    private set

  class Undo(val id: String, val inputs: JsonObject)
  class Notice(val text: String, val bad: Boolean, val undo: Undo?)
  var notice by mutableStateOf<Notice?>(null)
    private set

  /** Something to agree to first; answered once, and closing the sheet is a no. */
  class Confirm(val sheet: ViewSheet) {
    val said = CompletableDeferred<Boolean>()
    fun answer(yes: Boolean) { said.complete(yes) }
  }
  var confirm by mutableStateOf<Confirm?>(null)
    private set

  class Suggestion(val key: String, val value: JsonElement, val text: String)
  var suggestion by mutableStateOf<Suggestion?>(null)

  class Broken(val message: String, val at: String)
  var broken by mutableStateOf<Broken?>(null)

  @Serializable data class Pointed(val label: String, val path: String)
  var pointed by mutableStateOf<Pointed?>(null)
    private set

  /** Its chats and notebook, over it: one of them, or (null) the list. */
  class Chats(val start: Route?)
  var chats by mutableStateOf<Chats?>(null)
  private var opening = false

  /** Reads that couldn't be refreshed: what's on screen is from then. */
  var oldest by mutableStateOf<String?>(null)
    private set

  /** Opens a link the recipe names. */
  var onOpen: (String) -> Unit = {}
  /** The page takes the whole screen (not shrunk while changing it): its picture may be taken. */
  var whole = true

  val page: ViewPage? get() = if (trying) detail?.draft else detail?.current

  private var theme = if (dark) "dark" else "light"
  private var data = mapOf<String, ViewRead>()
  /** Answers for the version not being looked at, so Before and After switch without loading again. */
  private val aside = mutableMapOf<String, Map<String, ViewRead>>()
  /** Its record while trying a change: never saved. */
  private var trial: JsonObject? = null
  private val tried = mutableMapOf<String, Long>()
  private val running = mutableSetOf<String>()
  private var state = EMPTY
  private var rev = 0
  /** Set here and not yet saved, by name, with the words it came with. */
  private val dirty = linkedMapOf<String, String?>()
  private var saving: Job? = null
  private var waiting: Job? = null
  private var ready = false
  private var insets = 100 to 34
  private var pointing = false
  private var hand = 0L
  private var loaded = ""
  private var visible = false
  private var pulse: Job? = null
  private var photo: Job? = null
  private var quiet: Job? = null

  var web by mutableStateOf(make())
    private set

  // ---- The sealed page ----

  private fun make(): WebView = WebView(act).apply {
    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    setBackgroundColor(android.graphics.Color.TRANSPARENT)
    overScrollMode = View.OVER_SCROLL_NEVER
    isVerticalScrollBarEnabled = false
    isHorizontalScrollBarEnabled = false
    settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = false
      allowFileAccess = false
      allowContentAccess = false
      // A second lock on the page, under its own content policy.
      blockNetworkLoads = true
      setGeolocationEnabled(false)
      setSupportZoom(false)
      cacheMode = WebSettings.LOAD_NO_CACHE
      textZoom = 100
    }
    // The space for the bars and the keyboard is ours to give (insets, padding), not the web view's to guess.
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, _ -> WindowInsetsCompat.CONSUMED }
    setOnTouchListener { _, _ -> hand = SystemClock.elapsedRealtime(); false }
    setOnKeyListener { _, _, _ -> hand = SystemClock.elapsedRealtime(); false }
    val me = this
    addJavascriptInterface(object {
      @JavascriptInterface
      fun post(text: String) {
        val m = try { Net.json.parseToJsonElement(text).obj } catch (_: Exception) { null } ?: return
        scope.launch { if (web === me) got(m) }
      }
    }, "LifeOSView")
    webViewClient = object : WebViewClient() {
      /** The page never goes anywhere. */
      override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest) = true
      override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
        if (req.url.scheme in setOf("data", "about", "blob")) null
        else WebResourceResponse("text/plain", "utf-8", 403, "Sealed", emptyMap(), ByteArrayInputStream(ByteArray(0)))
      override fun onRenderProcessGone(view: WebView, d: RenderProcessGoneDetail): Boolean {
        if (web === view) {
          (view.parent as? ViewGroup)?.removeView(view)
          web = make()
          loaded = ""
          present()
        }
        view.destroy()
        return true
      }
    }
  }

  /** Its place on screen went. If the view is still open (a first version being remade), the next page gets a new one. */
  fun released(old: WebView) {
    if (web === old && scope.isActive) {
      web = make()
      loaded = ""
      ready = false
    }
    old.destroy()
  }

  private fun tell(m: JsonObject) = web.evaluateJavascript("window.__view && window.__view($m)", null)

  // ---- Opening ----

  fun open() {
    visible = true
    if (detail == null) {
      val kept: ViewDetail? = ViewCache.read(act, id, "page-$theme.json")
      if (kept != null) show(kept, cached = true)
    }
    scope.launch { load(opened = true) }
    startPulse()
  }

  /** Fetches the view again: after opening, and when the server says views changed. */
  suspend fun load(opened: Boolean = false) {
    val look = theme
    try {
      val d: ViewDetail = Net.get("/api/views/$id", mapOf("theme" to look) + if (opened) mapOf("opened" to "1") else emptyMap())
      if (look != theme) return
      error = null
      show(d, cached = false)
      if (d.current != null) ViewCache.write(act, id, "page-$look.json", d.copy(draft = null))
    } catch (e: kotlinx.coroutines.CancellationException) {
      throw e
    } catch (e: Exception) {
      if ((e as? NetError)?.status == 404) { ViewCache.forget(act, id); detail = null }
      if (detail == null) error = e.message
    }
  }

  @Serializable private class Kept(val rev: Int, val state: JsonObject, val dirty: Map<String, String?> = emptyMap())

  private fun show(d: ViewDetail, cached: Boolean) {
    val first = detail == null
    detail = d
    // A first version has nothing before it: show it as something to try. A change waits to be asked for.
    if (d.current == null && d.draft != null) trying = true
    if (d.draft == null) trying = false
    if (first) {
      state = d.state
      rev = d.rev
      val mine: Kept? = ViewCache.read(act, id, "state.json")
      if (mine != null && mine.rev >= d.rev) { state = mine.state; rev = mine.rev }
      // Set last time but never saved (no signal, the app was closed): it still counts.
      if (mine != null && mine.dirty.isNotEmpty()) {
        state = JsonObject(state + mine.state.filterKeys { it in mine.dirty })
        dirty.putAll(mine.dirty)
        flush()
      }
    } else if (!cached && d.rev > rev && saving?.isActive != true) {
      rev = d.rev
      state = JsonObject(d.state + mine())
    }
    present()
  }

  /** Puts the page for what's being looked at in the web view, if it isn't there already. */
  private fun present() {
    val p = page ?: return
    val key = "$trying:${p.hash}"
    if (key == loaded) return push(all = true)
    if (loaded.isNotEmpty()) aside[loaded] = data
    data = aside[key] ?: if (trying) emptyMap() else ViewCache.read(act, id, "data.json") ?: emptyMap()
    trial = null
    loaded = key
    ready = false
    oldest = null
    broken = null
    tried.clear()
    web.loadDataWithBaseURL(null, p.doc.replace("LIFEOS_BLOCK_KEY", "android"), "text/html", "utf-8", null)
  }

  fun tryIt(on: Boolean) {
    if (trying == on || (on && detail?.draft == null)) return
    trying = on
    present()
  }

  fun close() {
    visible = false
    confirm?.answer(false)
    if (dirty.isNotEmpty()) flush()
    scope.cancel()
    // On screen, it goes when its place does.
    if (!web.isAttachedToWindow) web.destroy()
  }

  /** Back in front, or away. */
  fun active(on: Boolean) {
    visible = on
    if (on) {
      web.onResume()
      if (ready) scope.launch { refresh(null) }
      startPulse()
    } else {
      pulse?.cancel()
      web.onPause()
      if (dirty.isNotEmpty()) flush()
    }
  }

  fun look(dark: Boolean) {
    val t = if (dark) "dark" else "light"
    if (t == theme) return
    theme = t
    scope.launch { load() }
  }

  fun setInsets(top: Int, bottom: Int) {
    if (insets == top to bottom) return
    insets = top to bottom
    if (ready) tellInsets()
  }

  private fun tellInsets() = tell(buildJsonObject { put("type", "insets"); put("top", insets.first); put("bottom", insets.second) })

  fun point(on: Boolean) {
    if (!on) pointed = null
    pointing = on
    tell(buildJsonObject { put("type", "point"); put("on", on) })
  }

  /** Forget what's pointed at, and wait for another. */
  fun repoint() { point(false); point(true) }

  // ---- Talking to the page ----

  private fun reads(): Map<String, JsonObject> =
    page?.recipe?.get("reads").obj?.mapNotNull { (k, v) -> v.obj?.let { k to it } }?.toMap().orEmpty()
  private fun JsonObject.flag(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true

  private fun push(all: Boolean = false, only: List<String>? = null, gone: List<String> = emptyList()) {
    if (!ready) return
    val reads = reads()
    val d = mutableMapOf<String, JsonElement>()
    val s = mutableMapOf<String, JsonElement>()
    for (k in only ?: reads.keys.toList()) {
      if (reads[k]?.flag("ask") != false) continue
      val r = data[k]
      r?.data?.let { d[k] = it }
      s[k] = buildJsonObject {
        put("state", r?.state ?: "loading")
        r?.at?.let { put("at", it) }
        r?.message?.let { put("message", it) }
      }
    }
    tell(buildJsonObject {
      put("type", "update")
      put("data", JsonObject(d))
      put("status", JsonObject(s))
      put("gone", JsonArray(gone.map { JsonPrimitive(it) }))
      if (all) {
        put("state", if (trying) trial ?: state else state)
        put("prefs", JsonObject(detail?.prefs.orEmpty().associate { it.key to (it.value ?: JsonNull) }))
        put("chats", detail?.chats ?: EMPTY)
        put("mode", if (trying) "practice" else "live")
      }
    })
  }

  private fun reply(m: JsonObject, result: JsonElement) = tell(buildJsonObject {
    put("type", "result")
    put("call", m["call"] ?: JsonNull)
    put("result", result)
  })

  private suspend fun got(m: JsonObject) {
    when (m["type"].str) {
      "ready" -> {
        ready = true
        tellInsets()
        push(all = true)
        if (pointing) point(true)
        scope.launch { delay(90); drawn = true }
        refresh(null)
      }
      "act" -> act(m)
      "read" -> {
        val name = m["id"].str ?: ""
        val r = ask(name, m["inputs"].obj)
        reply(m, buildJsonObject {
          put("state", r.state)
          put("data", r.data ?: JsonNull)
          r.message?.let { put("message", it) }
        })
      }
      "refresh" -> refresh(m["ids"].strings.ifEmpty { null })
      "save" -> {
        val s = m["state"].obj ?: return
        if (trying) { trial = s; return }
        val words = m["words"].obj
        for (k in m["keys"].strings) {
          state = JsonObject(state + (k to (s[k] ?: JsonNull)))
          dirty[k] = words?.get(k).str
        }
        hold()
        waiting?.cancel()
        waiting = scope.launch { delay(300); flush() }
      }
      "suggest" -> {
        val key = m["key"].str ?: return
        val text = m["text"].str?.takeIf { it.isNotBlank() } ?: return
        val value = m["value"] ?: JsonNull
        if (!trying && (detail?.prefs?.find { it.key == key }?.value ?: JsonNull) != value) suggestion = Suggestion(key, value, text)
      }
      "open" -> follow(m)
      "chat" -> chat(m)
      "img" -> picture(m)
      "haptic" -> if (visible) buzz(m["kind"].str ?: "light")
      "awake" -> web.keepScreenOn = m.flag("on")
      "broke" -> broken = Broken((m["message"].str ?: "").take(300), (m["where"].str ?: "").take(600))
      "pointed" -> m["path"].str?.let { pointed = Pointed(m["label"].str ?: "this", it); buzz("tick") }
    }
  }

  fun buzz(kind: String) {
    web.performHapticFeedback(when (kind) {
      "tick" -> HapticFeedbackConstants.CLOCK_TICK
      "medium", "rigid" -> HapticFeedbackConstants.LONG_PRESS
      "success" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
      "error" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
      else -> HapticFeedbackConstants.VIRTUAL_KEY
    })
  }

  /** Things only a person may start need a finger on the screen (or the keyboard up) moments before. */
  private fun byHand(): Boolean {
    val typing = ViewCompat.getRootWindowInsets(web)?.isVisible(WindowInsetsCompat.Type.ime()) == true
    val spoken = act.getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled == true
    return typing || spoken || SystemClock.elapsedRealtime() - hand < 8000
  }

  // ---- Reading ----

  @Serializable private class Ask(val reads: List<String>, val inputs: JsonObject? = null, val draft: Boolean)
  @Serializable private class Answers(val reads: Map<String, ViewRead> = emptyMap())

  private suspend fun ask(name: String, inputs: JsonObject? = null): ViewRead = try {
    Net.call<Ask, Answers>("POST", "/api/views/$id/data", Ask(listOf(name), inputs, trying)).reads[name]
      ?: ViewRead("failed", message = "No answer.")
  } catch (e: kotlinx.coroutines.CancellationException) {
    throw e
  } catch (e: Exception) {
    ViewRead("failed", Instant.now().toString(), message = e.message)
  }

  suspend fun refresh(names: List<String>?) {
    val reads = reads()
    val mine = (names ?: reads.keys.toList()).filter { reads[it]?.flag("ask") == false && it !in running }
    if (mine.isEmpty()) return
    val version = loaded
    val now = SystemClock.elapsedRealtime()
    // One request each, so a slow app doesn't hold up a quick one.
    mine.map { k ->
      tried[k] = now
      running += k
      scope.launch {
        val r = try { ask(k) } finally { running -= k }
        if (version == loaded) take(k, r, reads[k]?.get("onFail").str == "last")
      }
    }.joinAll()
    if (version == loaded) settled(reads)
  }

  private fun take(k: String, r: ViewRead, last: Boolean) {
    val old = data[k]
    // Still worth showing, as long as it says how old it is.
    val now = if (r.state == "failed" && last && old?.data != null) old.copy(state = "failed", message = r.message) else r
    data = data + (k to now)
    push(only = listOf(k), gone = if (now.data == null) listOf(k) else emptyList())
  }

  private fun settled(reads: Map<String, JsonObject>) {
    oldest = data.filter { (k, r) -> k in reads && r.state == "failed" && r.data != null }.mapNotNull { it.value.at }.minOrNull()
    if (trying) return
    // Only answers the recipe says may be shown old are kept on the phone.
    ViewCache.write(act, id, "data.json", data.filter { (k, r) -> reads[k]?.get("onFail").str == "last" && r.data != null })
    if (reads.isEmpty() || data.values.any { it.state == "ok" }) takePhoto()
  }

  /** Each read's own pace, while the view is in front. */
  private fun startPulse() {
    pulse?.cancel()
    pulse = scope.launch {
      while (isActive) {
        delay(2000)
        if (!visible || !ready) continue
        val now = SystemClock.elapsedRealtime()
        val due = reads().filter { (k, r) ->
          val every = (r["every"] as? JsonPrimitive)?.doubleOrNull ?: return@filter false
          now - (tried[k] ?: 0) >= maxOf(15.0, every) * 1000
        }.keys.toList()
        if (due.isNotEmpty()) scope.launch { refresh(due) }
      }
    }
  }

  // ---- Doing ----

  @Serializable private data class Act(val action: String, val inputs: JsonObject, val call: String, val token: String? = null, val draft: Boolean)

  private suspend fun act(m: JsonObject) {
    if (!byHand()) return reply(m, buildJsonObject { put("status", "refused"); put("message", "Only a tap can do that.") })
    val undo = m["undo"].obj?.let { u -> u["id"].str?.let { Undo(it, u["inputs"].obj ?: EMPTY) } }
    val r = perform(m["id"].str ?: "", m["inputs"].obj ?: EMPTY, m["call"].str ?: UUID.randomUUID().toString(), undo)
    reply(m, buildJsonObject { put("status", r.status); put("message", r.message); put("data", r.data ?: JsonNull) })
  }

  fun undo(u: Undo) {
    notice = null
    buzz("light")
    scope.launch { if (perform(u.id, u.inputs, UUID.randomUUID().toString(), null).status == "done") say("Undone") }
  }

  private suspend fun agree(sheet: ViewSheet): Boolean {
    confirm?.answer(false)
    val c = Confirm(sheet)
    confirm = c
    val yes = c.said.await()
    if (confirm === c) confirm = null
    return yes
  }

  private suspend fun perform(name: String, inputs: JsonObject, call: String, undo: Undo?): ViewResult {
    val a = Act(name, inputs, call, draft = trying)
    var r = send(a)
    val sheet = r.sheet
    if (r.status == "confirm" && sheet != null && r.token != null) {
      if (!agree(sheet)) return ViewResult("refused", "Not done")
      r = send(a.copy(token = r.token))
    }
    when (r.status) {
      "done" -> {
        say(r.message, undo = undo)
        val then = page?.recipe?.get("actions").obj?.get(name).obj?.get("then").strings
        // Lights and the like take a moment to report back.
        if (then.isNotEmpty()) scope.launch { delay(700); refresh(then) }
      }
      "waiting", "practice" -> say(r.message)
      else -> { say(r.message, bad = true); buzz("error") }
    }
    return r
  }

  private suspend fun send(a: Act): ViewResult = try {
    Net.call("POST", "/api/views/$id/act", a)
  } catch (e: kotlinx.coroutines.CancellationException) {
    throw e
  } catch (e: Exception) {
    ViewResult("failed", e.message ?: "It didn't work.")
  }

  fun say(text: String, bad: Boolean = false, undo: Undo? = null) {
    notice = Notice(text, bad, undo)
    quiet?.cancel()
    quiet = scope.launch { delay(if (undo != null || bad) 5000 else 2400); notice = null }
  }

  private suspend fun follow(m: JsonObject) {
    if (!byHand()) return
    val link = page?.recipe?.get("links").obj?.get(m["id"].str ?: "").obj?.get("url").str ?: return
    val given = m["inputs"].obj ?: EMPTY
    if (link.startsWith("$")) {
      // An address out of the app's own data: shown first, since the view chose it.
      val to = given[link.drop(1)].str?.takeIf { it.startsWith("https://") } ?: return
      if (agree(ViewSheet("Open this page?", "Browser", listOf(listOf("Address", to))))) onOpen(to)
      return
    }
    val to = Regex("\\$([a-z]\\w*)").replace(link) { w ->
      given[w.groupValues[1]].str?.let { URLEncoder.encode(it, "UTF-8").replace("+", "%20") } ?: w.value
    }
    // A note or a chat of LifeOS's own opens over the view.
    val u = android.net.Uri.parse(to)
    val own = if (u.scheme != "lifeos" || chats != null) null else when (u.host) {
      "note" -> Router.note(u.pathSegments.joinToString("/"))
      "chat" -> u.pathSegments.firstOrNull()?.let { Route.Chat(it) }
      else -> null
    }
    if (own != null) chats = Chats(own) else onOpen(to)
  }

  /** The sealed page can't fetch, so pictures the recipe names (film posters) are handed in whole. */
  private suspend fun picture(m: JsonObject) {
    val q = m["inputs"].obj.orEmpty().mapNotNull { (k, v) -> v.str?.let { k to it } }.toMap() + if (trying) mapOf("draft" to "1") else emptyMap()
    val name = URLEncoder.encode(m["id"].str ?: "", "UTF-8")
    val f = java.io.File.createTempFile("view", ".img", act.cacheDir)
    val src = try {
      val query = q.entries.joinToString("&") { (k, v) -> "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}" }
      Net.download("/api/views/$id/img/$name${if (query.isEmpty()) "" else "?$query"}", f)
      withContext(Dispatchers.IO) { "data:image/jpeg;base64," + Base64.encodeToString(f.readBytes(), Base64.NO_WRAP) }
    } catch (e: kotlinx.coroutines.CancellationException) {
      throw e
    } catch (_: Exception) { null } finally { f.delete() }
    reply(m, buildJsonObject { src?.let { put("src", it) } })
  }

  // ---- Its own record ----

  private fun mine() = state.filterKeys { it in dirty }

  /** Kept on the phone until the server has it. */
  private fun hold() = ViewCache.write(act, id, "state.json", Kept(rev, state, dirty.toMap()))

  @Serializable private class StateBody(val rev: Int, val state: JsonObject, val words: Map<String, String>)
  @Serializable private class Saved(val rev: Int, val state: JsonObject = JsonObject(emptyMap()))

  private fun flush() {
    waiting?.cancel()
    if (saving?.isActive == true) return
    saving = saver.launch { saveAll(); hold() }
  }

  /** Saves until there's nothing left to save. Changes made elsewhere meanwhile are kept; the same name goes to us. */
  private suspend fun saveAll() {
    var tries = 0
    while (dirty.isNotEmpty() && tries++ < 8) {
      val going = dirty.toMap()
      dirty.clear()
      try {
        val words = going.mapNotNull { (k, w) -> w?.let { k to it } }.toMap()
        rev = Net.call<StateBody, Saved>("PUT", "/api/views/$id/state", StateBody(rev, state, words)).rev
      } catch (e: Exception) {
        for ((k, w) in going) if (k !in dirty) dirty[k] = w
        if ((e as? NetError)?.status != 409) {
          // Kept on the phone; tried again shortly, or when it's next opened.
          if (scope.isActive) waiting = scope.launch { delay(5000); flush() }
          return
        }
        // Changed on another device since: theirs, with what was just set here on top.
        val now = try { Net.get<Saved>("/api/views/$id") } catch (_: Exception) { return }
        rev = now.rev
        state = JsonObject(now.state + mine())
        if (scope.isActive) push(all = true)
      }
    }
  }

  // ---- Changing it ----

  @Serializable private class PrefBody(val value: JsonElement, val text: String)

  fun answer(s: Suggestion, yes: Boolean) {
    suggestion = null
    if (!yes) return
    scope.launch {
      try {
        Net.fire("PUT", "/api/views/$id/prefs/${URLEncoder.encode(s.key, "UTF-8")}", PrefBody(s.value, s.text))
        detail = detail?.let { d -> d.copy(prefs = d.prefs.filter { it.key != s.key } + ViewPref(s.key, s.value, s.text)) }
        push(all = true)
        say("I’ll remember that")
      } catch (e: Exception) { say(e.message ?: "Couldn’t save that.", bad = true) }
    }
  }

  suspend fun forget(p: ViewPref) {
    Net.fire("DELETE", "/api/views/$id/prefs/${URLEncoder.encode(p.key, "UTF-8")}")
    detail = detail?.let { d -> d.copy(prefs = d.prefs.filter { it.key != p.key }) }
    push(all = true)
  }

  // ---- Its chats ----

  @Serializable private class StartBody(val start: String, val inputs: JsonObject, val draft: Boolean)
  @Serializable private class AskBody(val text: String, val files: List<String>, val screen: String)
  @Serializable private class SawBody(val chat: String, val screen: String)

  /** A button in it: LifeOS finds or starts the chat, and shows it over the view. */
  private suspend fun chat(m: JsonObject) {
    fun answer(status: String, message: String) = reply(m, buildJsonObject { put("status", status); put("message", message) })
    if (!byHand()) return answer("refused", "Only a tap can do that.")
    // A second tap while the first is on its way would start two.
    if (opening || chats != null) return answer("refused", "Already opening")
    opening = true
    buzz("light")
    try {
      val r: ViewChatStart = Net.call("POST", "/api/views/$id/chats", StartBody(m["id"].str ?: "", m["inputs"].obj ?: EMPTY, trying))
      if (r.status == "open" && r.chatId != null) {
        // Words to change first, unless something is already typed there.
        val box = "chat:${r.chatId}"
        if (r.draft != null && Drafts.get(act, box).isEmpty()) Drafts.put(act, box, r.draft)
        chats = Chats(Route.Chat(r.chatId))
      } else say(r.message ?: "")
      answer(if (r.status == "open") "done" else r.status, r.message ?: "")
    } catch (e: kotlinx.coroutines.CancellationException) {
      throw e
    } catch (e: Exception) {
      say(e.message ?: "It didn't work.", bad = true)
      answer("failed", e.message ?: "It didn't work.")
    } finally { opening = false }
  }

  /** Starts a chat about the view with these words. */
  suspend fun ask(text: String, files: List<String>): ViewChatStart =
    Net.call("POST", "/api/views/$id/chats", AskBody(text, files, screen()))

  /** One of its chats is being opened: it's told what's on the screen now. */
  suspend fun saw(chat: String) {
    try { Net.fire("POST", "/api/views/$id/chats", SawBody(chat, screen())) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) {}
  }

  /** What it says now, so a chat about it knows what the person is looking at. */
  private suspend fun screen(): String {
    val said = CompletableDeferred<String>()
    web.evaluateJavascript("document.getElementById('app')?.innerText.slice(0, 1500) ?? ''") {
      said.complete(try { Net.json.parseToJsonElement(it).str ?: "" } catch (_: Exception) { "" })
    }
    return said.await()
  }

  @Serializable private class ChangeBody(val text: String, val files: List<String>, val pointed: Pointed? = null)

  suspend fun change(text: String, files: List<String> = emptyList()) {
    val v: ViewLook = Net.call("POST", "/api/views/$id/change", ChangeBody(text, files, pointed))
    if (pointing) repoint()
    broken = null
    detail = detail?.copy(view = v)
  }

  /** keep, drop or undo. */
  suspend fun settle(verb: String) {
    Net.fire("POST", "/api/views/$id/$verb")
    trying = false
    load()
    store.refreshViews()
  }

  // ---- How it looks ----

  /** Its picture for the gallery: the screen as it was last seen, from just under the top bar. */
  private fun takePhoto() {
    photo?.cancel()
    photo = scope.launch {
      delay(1200)
      if (!visible || trying || !whole || confirm != null || !web.isAttachedToWindow || !act.hasWindowFocus()) return@launch
      val at = IntArray(2)
      web.getLocationInWindow(at)
      val top = ((insets.first - 6) * act.resources.displayMetrics.density).toInt()
      val height = minOf((web.width * 1.25).toInt(), web.height - top)
      if (web.width < 200 || height < 200) return@launch
      val from = Rect(at[0], at[1] + top, at[0] + web.width, at[1] + top + height)
      val img = Bitmap.createBitmap(420, 420 * height / web.width, Bitmap.Config.ARGB_8888)
      val dark = theme == "dark"
      try {
        PixelCopy.request(act.window, from, img, { ok ->
          if (ok == PixelCopy.SUCCESS) {
            ViewCache.setPicture(act.applicationContext, id, dark, img)
            ViewCache.writer.execute { Handler(Looper.getMainLooper()).post { store.viewPictures++ } }
          }
        }, Handler(Looper.getMainLooper()))
      } catch (_: IllegalArgumentException) {} // The window went away.
    }
  }
}
