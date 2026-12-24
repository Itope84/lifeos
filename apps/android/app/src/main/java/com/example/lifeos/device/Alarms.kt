package com.example.lifeos.device

import com.example.lifeos.R

import android.app.Activity
import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import okhttp3.Request
import org.json.JSONArray
import java.time.Instant

/**
 * Alarms and timed reminders from LifeOS tasks. The phone sets an exact alarm for each one coming up
 * (GET /api/alarms), so they ring on time with the link down; the server's message is the same tag, so a reminder
 * never shows twice. An alarm rings over the lock screen until stopped; a reminder is a notification.
 */
object Alarms {
    const val CHANNEL = "alarms"
    private const val FIRED = "fired"

    /** Fetch what's coming and set an exact alarm for each. Network; call off the main thread. */
    fun refresh(ctx: Context) {
        val prefs = Prefs(ctx)
        val base = com.example.lifeos.core.Net.base()
        if (base.isBlank() || prefs.token().isBlank()) return
        val list = try {
            com.example.lifeos.core.Net.http.newCall(
                Request.Builder().url("$base/api/alarms").header("Authorization", "Bearer ${prefs.token()}").build()
            ).execute().use { if (it.isSuccessful) JSONArray(it.body!!.string()) else return }
        } catch (_: Exception) { return }
        val am = ctx.getSystemService(AlarmManager::class.java)
        val kept = ctx.getSharedPreferences("alarms", Context.MODE_PRIVATE)
        val seen = mutableSetOf<String>()
        for (i in 0 until list.length()) {
            val o = list.getJSONObject(i)
            val id = o.optString("id"); val at = try { Instant.parse(o.optString("at")).toEpochMilli() } catch (_: Exception) { continue }
            seen += id
            val pi = pending(ctx, id, o.optString("text"), o.optBoolean("alarm"))
            try {
                if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms())
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
                else am.setAlarmClock(AlarmManager.AlarmClockInfo(at, Notify.open(ctx, null)), pi)
            } catch (_: SecurityException) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) }
        }
        // Alarms removed or changed on the server: cancel the ones we set before.
        for (old in kept.getStringSet("set", emptySet())!! - seen) am.cancel(pending(ctx, old, "", false))
        kept.edit().putStringSet("set", seen).apply()
    }

    private fun pending(ctx: Context, id: String, text: String, alarm: Boolean): PendingIntent =
        PendingIntent.getBroadcast(ctx, id.hashCode(),
            Intent(ctx, AlarmReceiver::class.java).putExtra("id", id).putExtra("text", text).putExtra("alarm", alarm),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** Ring (alarm) or notify (reminder), once per task whichever route gets here first. */
    fun fire(ctx: Context, id: String, text: String, alarm: Boolean) {
        val fired = ctx.getSharedPreferences("alarms", Context.MODE_PRIVATE)
        if (id.isNotEmpty() && fired.getBoolean("$FIRED.$id", false)) return
        if (id.isNotEmpty()) fired.edit().putBoolean("$FIRED.$id", true).apply()
        if (alarm) ring(ctx, id, text, fromFire = true)
        else LiveLinkService.show(ctx, "Reminder", text, "/", id)
    }

    fun ring(ctx: Context, id: String, text: String, fromFire: Boolean = false) {
        if (!fromFire) { fire(ctx, id, text, true); return }
        Notify.channel(ctx, CHANNEL, "Alarms", NotificationManager.IMPORTANCE_HIGH)
        val full = PendingIntent.getActivity(ctx, id.hashCode(),
            Intent(ctx, AlarmActivity::class.java).putExtra("text", text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Alarm").setContentText(text)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setFullScreenIntent(full, true)
            .setContentIntent(full).setAutoCancel(true).build()
        try { NotificationManagerCompat.from(ctx).notify(id.hashCode(), n) } catch (_: SecurityException) {}
        try { ctx.startActivity(Intent(ctx, AlarmActivity::class.java).putExtra("text", text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }
}

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Alarms.fire(context, intent.getStringExtra("id") ?: "", intent.getStringExtra("text") ?: "", intent.getBooleanExtra("alarm", false))
    }
}

/** Over the lock screen: the alarm's text and Stop. Rings (alarm volume) for up to three minutes. */
class AlarmActivity : Activity() {
    private var tone: Ringtone? = null
    private val main = Handler(Looper.getMainLooper())

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true); setTurnScreenOn(true)
            getSystemService(KeyguardManager::class.java)?.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val text = intent.getStringExtra("text").orEmpty()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#161614"))
            setPadding(64, 64, 64, 64)
        }
        box.addView(TextView(this).apply { this.text = "Alarm"; textSize = 18f; setTextColor(Color.parseColor("#e07a52")); gravity = Gravity.CENTER })
        box.addView(TextView(this).apply { this.text = text; textSize = 30f; setTextColor(Color.WHITE); gravity = Gravity.CENTER; setPadding(0, 32, 0, 64) })
        box.addView(Button(this).apply { this.text = "Stop"; textSize = 20f; setOnClickListener { finish() } })
        setContentView(box)
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            tone = RingtoneManager.getRingtone(this, uri)?.apply {
                audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
                if (Build.VERSION.SDK_INT >= 28) isLooping = true
                play()
            }
        } catch (_: Exception) {}
        main.postDelayed({ finish() }, 3 * 60_000L)
    }

    override fun onDestroy() {
        try { tone?.stop() } catch (_: Exception) {}
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
