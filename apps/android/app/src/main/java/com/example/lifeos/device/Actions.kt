package com.example.lifeos.device

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import com.example.lifeos.core.Net
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/** Answers from a notification without opening the app: Allow / No on an approval, Reply on a finished chat. */
class Actions : BroadcastReceiver() {
  companion object {
    const val ALLOW = "com.example.lifeos.ALLOW"
    const val NO = "com.example.lifeos.NO"
    const val REPLY = "com.example.lifeos.REPLY"
    private const val TEXT = "text"

    fun intent(ctx: Context, action: String, notification: Int, approvalId: String? = null, chatId: String? = null): PendingIntent {
      val i = Intent(ctx, Actions::class.java).setAction(action)
        .putExtra("notification", notification).putExtra("approvalId", approvalId).putExtra("chatId", chatId)
      // A reply needs a mutable intent (the typed text is added to it).
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (action == REPLY) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE)
      return PendingIntent.getBroadcast(ctx, (action + notification).hashCode(), i, flags)
    }

    fun reply(ctx: Context, notification: Int, chatId: String): NotificationCompat.Action =
      NotificationCompat.Action.Builder(0, "Reply", intent(ctx, REPLY, notification, chatId = chatId))
        .addRemoteInput(RemoteInput.Builder(TEXT).setLabel("Message").build())
        .setAllowGeneratedReplies(false)
        .build()
  }

  override fun onReceive(ctx: Context, intent: Intent) {
    val id = intent.getIntExtra("notification", 0)
    val done = goAsync()
    Thread {
      try {
        val (path, body) = when (intent.action) {
          ALLOW, NO -> "/api/approvals/${intent.getStringExtra("approvalId")}" to
            JSONObject().put("decision", if (intent.action == ALLOW) "once" else "no")
          REPLY -> {
            val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()?.trim()
            if (text.isNullOrEmpty()) return@Thread
            "/api/chats/${intent.getStringExtra("chatId")}/messages" to JSONObject().put("text", text).put("files", JSONArray())
          }
          else -> return@Thread
        }
        val req = Request.Builder().url("${Net.base()}$path")
          .header("Authorization", "Bearer ${Prefs(ctx).token()}")
          .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        Net.http.newCall(req).execute().close()
        NotificationManagerCompat.from(ctx).cancel(id)
      } catch (_: Exception) {
      } finally {
        done.finish()
      }
    }.start()
  }
}
