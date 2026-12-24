package com.example.lifeos.core

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream

@Serializable private data class Started(val id: String)
@Serializable private data class Partial(val partial: String)
@Serializable data class DictatedText(val text: String)
@Serializable data class TidyIn(val text: String, val chatId: String? = null)

/**
 * The composer's mic. The phone records 16 kHz mono audio and streams it to LifeOS a second at a time; the Mac
 * turns it into words (Parakeet on its Neural Engine) and sends back the words so far, then the final words when
 * you stop. The box tidies those with the helper model (see Composer). Mirrors Dictation.swift.
 */
class Dictation(@Suppress("unused") private val ctx: Context) {
  var listening by mutableStateOf(false)
    private set
  /** Finishing: the last audio is going up and the final words are on their way. */
  var finishing by mutableStateOf(false)
    private set
  /** The words so far while listening; the final words once finished. */
  var text by mutableStateOf("")
    private set
  var error by mutableStateOf<String?>(null)
  /** Goes up each time a dictation's final words are in. */
  var done by mutableIntStateOf(0)
    private set

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  @Volatile private var recording = false
  private val pending = ByteArrayOutputStream()
  private var reader: Thread? = null

  fun toggle() = if (listening) stop() else start()

  @SuppressLint("MissingPermission")
  fun start() {
    if (listening || finishing) return
    // It would hear itself, and the Mac hasn't room for both.
    Reader.close()
    error = null
    text = ""
    val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val rec = try {
      AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE * 2))
    } catch (_: Exception) { null }
    if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) { rec?.release(); error = "Couldn't start the mic."; return }
    synchronized(pending) { pending.reset() }
    recording = true
    listening = true
    rec.startRecording()
    reader = Thread {
      val buf = ByteArray(3200)
      while (recording) {
        val n = rec.read(buf, 0, buf.size)
        if (n > 0) synchronized(pending) { pending.write(buf, 0, n) }
      }
      try { rec.stop() } catch (_: Exception) {}
      rec.release()
    }.also { it.start() }

    scope.launch {
      var id: String? = null
      try {
        id = Net.json.decodeFromString<Started>(Net.send("POST", "/api/dictation")).id
        while (recording) {
          delay(700)
          val chunk = take()
          if (chunk.isNotEmpty()) text = send(id, chunk)
        }
        finishing = true
        withContext(Dispatchers.IO) { reader?.join(2000) }
        take().takeIf { it.isNotEmpty() }?.let { send(id, it) }
        text = Net.json.decodeFromString<DictatedText>(Net.send("POST", "/api/dictation/$id/finish")).text
        done++
      } catch (e: Exception) {
        recording = false
        error = e.message ?: "Dictation stopped."
        id?.let { scope.launch { try { Net.send("DELETE", "/api/dictation/$it") } catch (_: Exception) {} } }
      }
      listening = false
      finishing = false
    }
  }

  /** Stop listening; the final words follow. */
  fun stop() {
    recording = false
    listening = false
  }

  private fun take(): ByteArray = synchronized(pending) { pending.toByteArray().also { pending.reset() } }

  private suspend fun send(id: String, pcm: ByteArray): String =
    Net.json.decodeFromString<Partial>(Net.send("POST", "/api/dictation/$id/audio", pcm.toRequestBody(PCM))).partial

  private companion object {
    const val RATE = 16000
    val PCM = "application/octet-stream".toMediaType()
  }
}
