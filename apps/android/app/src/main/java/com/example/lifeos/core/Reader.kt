package com.example.lifeos.core

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaDataSource
import android.media.MediaMetadata
import android.media.MediaPlayer
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.PowerManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.example.lifeos.R
import com.example.lifeos.device.Notify
import com.example.lifeos.device.Prefs

/** Something to read aloud: a reply, a page, a note. */
data class ReadSource(
  /** Which button shows it's the one playing. */
  val key: String,
  val title: String,
  /** The markdown as written; the server turns it into words to say. */
  val text: String,
  /** Where it is in the app ("lifeos://chat/…"), for a tap on the player. */
  val link: String? = null,
  /** From a private notebook: its name stays off the lock screen, and its words off the outside-home address. */
  val isPrivate: Boolean = false,
  /** Another voice than the one in Settings, to try it. */
  val voice: String? = null,
  /** Where to start, when it isn't the top ("Read from here"). */
  val from: ReadFrom? = null,
)

/** The words as shown from the place chosen on, and those just before it, to tell the same words apart. */
@Serializable data class ReadFrom(val text: String, val before: String = "")

@Serializable private data class SpeechAsk(val text: String, val voice: String? = null, val private: Boolean? = null, val from: ReadFrom? = null)
@Serializable private data class SpeechStarted(val id: String, val parts: List<Int>, val start: Int = 0, val next: List<Int> = emptyList())

/**
 * Reads things aloud in the Mac's voice (Kokoro), a paragraph at a time, with the next one fetched while this one
 * plays. One for the whole app, so it carries on from screen to screen and with the phone locked (the live link's
 * service keeps the app alive). Mirrors Reader.swift and lib/reading.ts. Used from the main thread only.
 */
@SuppressLint("StaticFieldLeak") // The application's own context.
object Reader {
  enum class State { Loading, Playing, Paused, Failed }
  private val speeds = listOf(1f, 1.25f, 1.5f, 1.75f)

  var source by mutableStateOf<ReadSource?>(null)
    private set
  var state by mutableStateOf(State.Paused)
    private set
  /** How long each paragraph is, in characters, and the one being said. */
  var parts by mutableStateOf<List<Int>>(emptyList())
    private set
  var part by mutableIntStateOf(0)
    private set
  /** Where Next goes from each: past a whole table. */
  private var next = emptyList<Int>()
  /** How far through it all, 0 to 1. */
  var at by mutableFloatStateOf(0f)
    private set
  var error by mutableStateOf("")
    private set
  var speed by mutableFloatStateOf(1f)
    private set

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private lateinit var app: Context
  private var id = ""
  private var player: MediaPlayer? = null
  private val sounds = mutableMapOf<Int, Deferred<ByteArray>>()
  /** Goes up with each new source or jump; what was on its way for an older one is dropped. */
  private var run = 0
  /** A reading the server no longer has is started again once, not for ever. */
  private var retried = false
  private var ticker: Job? = null
  private var session: MediaSession? = null
  private var wake: PowerManager.WakeLock? = null
  private var focus: AudioFocusRequest? = null
  /** Stopped by a call or an alarm, so it carries on after. */
  private var interrupted = false

  fun init(ctx: Context) {
    app = ctx.applicationContext
    speed = Prefs(app).string("readingSpeed").toFloatOrNull()?.takeIf { it in speeds } ?: 1f
  }

  /** The button beside something: starts it, or pauses and carries on when it's the one playing. */
  fun press(s: ReadSource) { if (source?.key == s.key) toggle() else read(s) }

  fun read(s: ReadSource) {
    drop()
    source = s
    parts = emptyList()
    part = 0
    at = 0f
    retried = false
    val mine = begin()
    scope.launch { start(null, mine) }
  }

  fun toggle() {
    interrupted = false
    when (state) {
      State.Playing -> pause()
      State.Paused -> resume()
      State.Failed -> {
        val mine = begin()
        val n = part
        scope.launch { if (parts.isEmpty() || id.isEmpty()) start(n.takeIf { parts.isNotEmpty() }, mine) else say(n, mine) }
      }
      State.Loading -> {}
    }
  }

  /** On a paragraph, or past a table; back to the start of this one, or the one before if it has only just begun. */
  fun skip(by: Int) {
    if (parts.isEmpty()) return
    val n = if (by > 0) next.getOrElse(part) { part + 1 } else if ((player?.currentPosition ?: 0) > 3000) part else maxOf(0, part - 1)
    if (n >= parts.size) return close()
    quiet()
    val mine = begin()
    scope.launch { say(n, mine) }
  }

  fun nextSpeed() {
    speed = speeds[(speeds.indexOf(speed) + 1) % speeds.size]
    Prefs(app).putString("readingSpeed", speed.toString())
    // Set on a paused player it would start it.
    if (state == State.Playing) pace()
    show()
  }

  fun close() {
    if (source == null) return
    drop()
    source = null
    state = State.Paused
    parts = emptyList()
    at = 0f
    error = ""
    leave()
  }

  // Playing

  private fun begin(): Int {
    run++
    state = State.Loading
    error = ""
    return run
  }

  /** [n]: the paragraph it had got to; null at first, for wherever it starts. */
  private suspend fun start(n: Int?, mine: Int) {
    val s = source ?: return
    try {
      val r: SpeechStarted = Net.call("POST", "/api/speech", SpeechAsk(s.text, s.voice, if (s.isPrivate) true else null, s.from))
      if (mine != run) return end(r.id)
      id = r.id
      parts = r.parts
      next = r.next
      say(minOf(n ?: r.start, r.parts.size - 1), mine)
    } catch (e: CancellationException) { throw e } catch (e: Exception) { fail(e, mine) }
  }

  private fun fail(e: Exception, mine: Int) {
    if (mine != run) return
    state = State.Failed
    error = e.message ?: "It couldn’t be read. Try again."
    show()
  }

  private fun sound(n: Int): Deferred<ByteArray> = sounds.getOrPut(n) { val i = id; scope.async { Net.bytes("/api/speech/$i/$n") } }

  /** Says paragraph [n], having the next one fetched meanwhile. */
  private suspend fun say(n: Int, mine: Int) {
    if (mine != run) return
    part = n
    at = through(0f)
    try {
      val data = sound(n).await()
      if (mine != run) return
      quiet()
      if (!enter()) throw NetError(0, "Something else is using the sound. Try again.")
      val p = MediaPlayer()
      player = p
      p.setAudioAttributes(SPEECH)
      p.setDataSource(Held(data))
      p.setOnCompletionListener { finished(it) }
      p.prepare()
      p.start()
      state = State.Playing
      pace()
      retried = false
      tick()
      show()
      sounds.keys.filter { it < n - 1 }.forEach { sounds.remove(it) }
      if (n + 1 < parts.size) sound(n + 1)
    } catch (e: Exception) {
      sounds.remove(n)
      if (mine != run) return
      // Paused for hours, or LifeOS restarted: start again where it was.
      if ((e as? NetError)?.status == 404 && !retried) {
        retried = true
        sounds.clear()
        return start(n, mine)
      }
      fail(e, mine)
    }
  }

  private fun pace() { try { player?.let { it.playbackParams = it.playbackParams.setSpeed(speed) } } catch (_: Exception) {} }

  private fun pause() {
    player?.pause()
    state = State.Paused
    if (wake?.isHeld == true) wake?.release()
    show()
  }

  private fun resume() {
    val p = player ?: return
    if (!enter()) return
    p.start()
    state = State.Playing
    pace()
    tick()
    show()
  }

  private fun through(here: Float): Float {
    val all = parts.sum()
    if (all == 0 || part >= parts.size) return 0f
    return (parts.take(part).sum() + parts[part] * here) / all
  }

  private fun tick() {
    ticker?.cancel()
    ticker = scope.launch {
      while (state == State.Playing) {
        player?.let { if (it.duration > 0) at = through(it.currentPosition.toFloat() / it.duration) }
        delay(250)
      }
    }
  }

  private fun finished(p: MediaPlayer) {
    if (p !== player || state != State.Playing) return
    if (part + 1 >= parts.size) return close()
    val n = part + 1
    // Quiet about waiting unless it does wait: the next one is normally here.
    val mine = ++run
    scope.launch {
      val late = launch { delay(300); if (mine == run) state = State.Loading }
      say(n, mine)
      late.cancel()
    }
  }

  private fun end(reading: String) {
    if (reading.isNotEmpty()) scope.launch { try { Net.fire("DELETE", "/api/speech/$reading") } catch (_: Exception) {} }
  }

  private fun quiet() {
    player?.let { it.setOnCompletionListener(null); it.release() }
    player = null
  }

  private fun drop() {
    run++
    ticker?.cancel()
    quiet()
    sounds.values.forEach { it.cancel() }
    sounds.clear()
    interrupted = false
    end(id)
    id = ""
  }

  /** A paragraph's WAV, from memory. */
  private class Held(private val data: ByteArray) : MediaDataSource() {
    override fun getSize() = data.size.toLong()
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
      if (position >= data.size) return -1
      val n = minOf(size, data.size - position.toInt())
      data.copyInto(buffer, offset, position.toInt(), position.toInt() + n)
      return n
    }
    override fun close() {}
  }

  // The phone around it

  private val SPEECH: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

  /** Headphones out: stop talking rather than carry on through the speaker. And the notification's buttons. */
  private val heard = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) = when (i.action) {
      AudioManager.ACTION_AUDIO_BECOMING_NOISY -> if (state == State.Playing) pause() else Unit
      BACK -> skip(-1)
      PLAY -> toggle()
      NEXT -> skip(1)
      STOP -> close()
      else -> Unit
    }
  }

  /** The sound is ours: other audio stops, the phone stays awake enough to fetch the next paragraph. */
  private fun enter(): Boolean {
    val am = app.getSystemService(AudioManager::class.java)
    val f = focus ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(SPEECH).setWillPauseWhenDucked(true)
      .setOnAudioFocusChangeListener { change ->
        when (change) {
          AudioManager.AUDIOFOCUS_GAIN -> if (interrupted) { interrupted = false; if (state == State.Paused) resume() }
          AudioManager.AUDIOFOCUS_LOSS -> if (state == State.Playing) pause()
          else -> if (state == State.Playing) { pause(); interrupted = true }
        }
      }.build().also { focus = it }
    if (am.requestAudioFocus(f) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
    val w = wake ?: app.getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lifeos:reading").apply { setReferenceCounted(false) }.also { wake = it }
    // Long enough for any paragraph and the wait for the next; each one takes it afresh.
    w.acquire(10 * 60_000L)
    if (session == null) {
      session = MediaSession(app, "LifeOS reading").apply {
        setCallback(object : MediaSession.Callback() {
          override fun onPlay() { if (state != State.Playing) toggle() }
          override fun onPause() { if (state == State.Playing) toggle() }
          override fun onSkipToNext() = skip(1)
          override fun onSkipToPrevious() = skip(-1)
          override fun onStop() = close()
        })
        isActive = true
      }
      val f2 = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY).apply { for (a in listOf(BACK, PLAY, NEXT, STOP)) addAction(a) }
      ContextCompat.registerReceiver(app, heard, f2, ContextCompat.RECEIVER_NOT_EXPORTED)
    }
    return true
  }

  private fun leave() {
    focus?.let { app.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) }
    focus = null
    if (wake?.isHeld == true) wake?.release()
    session?.let { it.isActive = false; it.release(); try { app.unregisterReceiver(heard) } catch (_: Exception) {} }
    session = null
    app.getSystemService(NotificationManager::class.java).cancel(NOTE)
  }

  /** The lock screen and notification player. */
  private fun show() {
    val s = source ?: return
    val m = session ?: return
    val p = player
    val title = if (s.isPrivate) "Private note" else s.title
    val sub = if (parts.size > 1) "${part + 1} of ${parts.size}" else "Reading aloud"
    m.setMetadata(
      MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title).putString(MediaMetadata.METADATA_KEY_ARTIST, "LifeOS · $sub")
        .putLong(MediaMetadata.METADATA_KEY_DURATION, p?.duration?.toLong() ?: -1).build(),
    )
    val now = when (state) {
      State.Playing -> PlaybackState.STATE_PLAYING
      State.Loading -> PlaybackState.STATE_BUFFERING
      State.Failed -> PlaybackState.STATE_ERROR
      State.Paused -> PlaybackState.STATE_PAUSED
    }
    m.setPlaybackState(
      PlaybackState.Builder()
        .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP)
        .setState(now, p?.currentPosition?.toLong() ?: 0, if (state == State.Playing) speed else 0f).build(),
    )
    if (!Notify.hasPermission(app)) return
    Notify.channel(app, "reading", "Reading aloud", NotificationManager.IMPORTANCE_LOW)
    fun button(icon: Int, label: String, action: String) = Notification.Action.Builder(
      Icon.createWithResource(app, icon), label,
      PendingIntent.getBroadcast(app, 0, Intent(action).setPackage(app.packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
    ).build()
    val playing = state == State.Playing
    val n = Notification.Builder(app, "reading")
      .setSmallIcon(R.drawable.ic_stat_lifeos).setContentTitle(title).setContentText(sub)
      .setContentIntent(Notify.openLink(app, s.link)).setOngoing(playing).setShowWhen(false)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .addAction(button(android.R.drawable.ic_media_previous, "Back a paragraph", BACK))
      .addAction(if (playing) button(android.R.drawable.ic_media_pause, "Pause", PLAY) else button(android.R.drawable.ic_media_play, "Play", PLAY))
      .addAction(button(android.R.drawable.ic_media_next, "Next paragraph", NEXT))
      .setDeleteIntent(PendingIntent.getBroadcast(app, 0, Intent(STOP).setPackage(app.packageName), PendingIntent.FLAG_IMMUTABLE))
      .setStyle(Notification.MediaStyle().setMediaSession(m.sessionToken).setShowActionsInCompactView(0, 1, 2)).build()
    try { app.getSystemService(NotificationManager::class.java).notify(NOTE, n) } catch (_: SecurityException) {}
  }

  private const val NOTE = 4110
  private const val BACK = "com.example.lifeos.READ_BACK"
  private const val PLAY = "com.example.lifeos.READ_PLAY"
  private const val NEXT = "com.example.lifeos.READ_NEXT"
  private const val STOP = "com.example.lifeos.READ_STOP"
}
