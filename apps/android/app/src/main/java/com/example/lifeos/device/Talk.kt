package com.example.lifeos.device

import com.example.lifeos.R

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.speech.RecognizerIntent
import android.widget.RemoteViews
import android.widget.Toast
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Home-screen widget: one tap to talk to today's Home agent. */
class TalkWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        val views = RemoteViews(ctx.packageName, R.layout.lifeos_talk_widget)
        val pi = PendingIntent.getActivity(
            ctx, 7501,
            Intent(ctx, TalkActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        views.setOnClickPendingIntent(R.id.lifeos_talk_root, pi)
        for (id in ids) mgr.updateAppWidget(id, views)
    }

    companion object {
        fun refresh(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, TalkWidget::class.java))
            if (ids.isNotEmpty()) TalkWidget().onUpdate(ctx, mgr, ids)
        }
    }
}

/**
 * Listens (Android's own speech recogniser), sends what was said to the Home agent (/api/home/ask), then opens the
 * app on that conversation. Invisible apart from the listening prompt.
 */
class TalkActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        if (Prefs(this).token().isBlank()) {
            Toast.makeText(this, "Sign in to LifeOS first.", Toast.LENGTH_LONG).show()
            openApp(null); return
        }
        val listen = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, "Ask LifeOS")
        try { startActivityForResult(listen, LISTEN) } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No speech recogniser on this phone; opening LifeOS.", Toast.LENGTH_LONG).show()
            openApp(null)
        }
    }

    @Deprecated("Activity result API is heavier than this needs")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val said = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim()
        if (requestCode != LISTEN || resultCode != RESULT_OK || said.isNullOrBlank()) { finish(); return }
        Toast.makeText(this, "Sent: $said", Toast.LENGTH_SHORT).show()
        val app = applicationContext
        Thread {
            val chat = send(app, said)
            runOnUiThread { openApp(chat) }
        }.start()
    }

    private fun send(ctx: Context, text: String): String? {
        val prefs = Prefs(ctx)
        val base = com.example.lifeos.core.Net.base()
        return try {
            val req = Request.Builder().url("$base/api/home/ask")
                .header("Authorization", "Bearer ${prefs.token()}")
                .post(JSONObject().put("text", text).toString().toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { r -> if (r.isSuccessful) JSONObject(r.body!!.string()).optString("chatId") else null }
        } catch (_: Exception) { null }
    }

    private fun openApp(chatId: String?) {
        val i = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            if (!chatId.isNullOrBlank()) data = Uri.parse("lifeos://chat/$chatId")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        if (i != null) startActivity(i)
        finish()
    }

    companion object {
        private const val LISTEN = 61
        private val http get() = com.example.lifeos.core.Net.http
    }
}
