package com.example.lifeos.device

import com.example.lifeos.R

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import okhttp3.OkHttpClient
import okhttp3.Request
import com.example.lifeos.core.Net
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Notifications with the app closed and no third-party push: a foreground service holds GET /api/notify/stream
 * open to the Mac over the tailnet (Android keeps a foreground service's network up in Doze). Each message is a
 * notification; alarms ring. On every connect it also sets exact alarms for what's coming, so they ring even if
 * the link is down then. A 15-minute worker is the backstop.
 */
class LiveLinkService : Service() {
    @Volatile private var running = false
    @Volatile private var call: okhttp3.Call? = null
    private val wake = Object()
    private var netCb: ConnectivityManager.NetworkCallback? = null
    @Volatile private var shown = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notify.channel(this, CHANNEL, "Connection to LifeOS", NotificationManager.IMPORTANCE_MIN)
        val n = status(this, "Connecting…")
        shown = "Connecting…"
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID, n)
        try {
            val cm = getSystemService(ConnectivityManager::class.java)
            val cb = object : ConnectivityManager.NetworkCallback() {
                private var last: Network? = null
                override fun onAvailable(network: Network) {
                    val changed = last != null && last != network
                    last = network
                    if (changed) try { call?.cancel() } catch (_: Exception) {}
                    kick()
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            netCb = cb
        } catch (_: Exception) {}
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!running) {
            running = true
            Thread({ loop() }, "lifeos-livelink").apply { isDaemon = true; start() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        try { call?.cancel() } catch (_: Exception) {}
        kick()
        try { netCb?.let { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) } } catch (_: Exception) {}
        super.onDestroy()
    }

    private fun kick() = synchronized(wake) { wake.notifyAll() }
    private fun pause(ms: Long) = synchronized(wake) { try { wake.wait(ms) } catch (_: InterruptedException) {} }

    private fun loop() {
        var backoff = 5_000L
        var downSince = 0L
        while (running) {
            val prefs = Prefs(this)
            Net.init(this)
            if (downSince != 0L) kotlinx.coroutines.runBlocking { Net.probe() }
            val base = Net.base()
            if (prefs.token().isBlank() || base.isBlank()) { pause(60_000); continue }
            var why = ""
            try {
                val req = Request.Builder().url("$base/api/notify/stream")
                    .header("Accept", "text/event-stream")
                    .header("Authorization", "Bearer ${prefs.token()}").get().build()
                val c = Net.streams.newCall(req); call = c
                c.execute().use { res ->
                    if (res.code == 401) throw java.io.IOException("signed out")
                    if (!res.isSuccessful) throw java.io.IOException("http ${res.code}")
                    backoff = 5_000L
                    downSince = 0L
                    show("Connected")
                    Alarms.refresh(this)
                    val src = res.body!!.source()
                    src.timeout().timeout(75, TimeUnit.SECONDS)
                    var event = ""
                    val data = StringBuilder()
                    while (running) {
                        val line = src.readUtf8Line() ?: break
                        when {
                            line.isEmpty() -> {
                                if (event == "notify" && data.isNotEmpty()) handle(data.toString())
                                event = ""; data.setLength(0)
                            }
                            line.startsWith(":") -> {}
                            line.startsWith("event:") -> event = line.substring(6).trim()
                            line.startsWith("data:") -> { if (data.isNotEmpty()) data.append('\n'); data.append(line.substring(5).trimStart()) }
                        }
                    }
                }
            } catch (e: Exception) {
                why = if (e.message == "signed out") "signed out" else ""
            } finally { call = null }
            if (!running) break
            if (downSince == 0L) downSince = System.currentTimeMillis()
            val brief = why.isEmpty() && System.currentTimeMillis() - downSince < 30_000L
            show(if (brief) "Reconnecting…" else "Not connected${if (why.isNotEmpty()) " · $why" else " · is the Mac reachable?"}")
            pause(backoff)
            backoff = (backoff * 2).coerceAtMost(300_000L)
        }
    }

    private fun handle(data: String) {
        val o = try { JSONObject(data) } catch (_: Exception) { return }
        // The Mac asking where the phone is (not a notification).
        o.optString("locate").takeIf { it.isNotBlank() }?.let { PhoneLocation.answer(this, it); return }
        val tag = o.optString("tag")
        if (o.optBoolean("alarm")) {
            Alarms.ring(this, tag, o.optString("body"))
            return
        }
        // The app's own screen shows what's happening while it's in front.
        if (inFront(this)) return
        show(this, o.optString("title", "LifeOS"), o.optString("body"), o.optString("url"), tag,
            o.optString("approvalId").ifBlank { null }, o.optString("chatId").ifBlank { null })
    }

    private fun show(text: String) {
        if (text == shown) return
        shown = text
        try { getSystemService(NotificationManager::class.java).notify(ID, status(this, text)) } catch (_: Exception) {}
    }

    companion object {
        private const val CHANNEL = "livelink"
        private const val ID = 7317
        const val MESSAGES = "messages"
        fun start(ctx: Context) {
            if (Prefs(ctx).token().isBlank()) return
            try {
                val i = Intent(ctx, LiveLinkService::class.java)
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (_: Exception) {
                // Refused from the background (Android 12+): the next app open or reboot starts it.
            }
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("lifeos-backstop",
                ExistingPeriodicWorkPolicy.KEEP, PeriodicWorkRequestBuilder<Backstop>(15, TimeUnit.MINUTES).build())
        }

        fun stop(ctx: Context) {
            try { ctx.stopService(Intent(ctx, LiveLinkService::class.java)) } catch (_: Exception) {}
            WorkManager.getInstance(ctx).cancelUniqueWork("lifeos-backstop")
        }

        fun inFront(ctx: Context): Boolean = try {
            ctx.getSystemService(ActivityManager::class.java).runningAppProcesses?.any {
                it.pid == android.os.Process.myPid() &&
                    it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
            } == true
        } catch (_: Exception) { false }

        /** A chat reply, an approval or a reminder: one notification per tag, opening the app there. */
        fun show(ctx: Context, title: String, body: String, url: String, tag: String, approvalId: String? = null, chatId: String? = null) {
            if (!Notify.hasPermission(ctx)) return
            Notify.channel(ctx, MESSAGES, "Replies and reminders", NotificationManager.IMPORTANCE_HIGH)
            // A view that's ready to try opens as itself.
            val view = Regex("^/view/([^/?#]+)").find(url)?.groupValues?.get(1)
            val chat = if (view != null) null else chatId ?: Regex("^/chat/([^/?#]+)").find(url)?.groupValues?.get(1)
            val id = tag.ifEmpty { title }.hashCode()
            val b = NotificationCompat.Builder(ctx, MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_lifeos)
                .setContentTitle(title)
                .setContentText(body.replace(Regex("\\s+"), " ").take(200))
                .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(600)))
                .setContentIntent(if (view != null) Notify.openLink(ctx, "lifeos://view/$view") else Notify.open(ctx, chat))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
            // Answer without opening the app, as on iPhone: Allow / No on an approval, Reply on a finished chat.
            if (approvalId != null) {
                b.addAction(0, "Allow", Actions.intent(ctx, Actions.ALLOW, id, approvalId = approvalId))
                b.addAction(0, "No", Actions.intent(ctx, Actions.NO, id, approvalId = approvalId))
            } else if (chat != null) {
                b.addAction(Actions.reply(ctx, id, chat))
            }
            try { NotificationManagerCompat.from(ctx).notify(id, b.build()) } catch (_: SecurityException) {}
        }

        private fun status(ctx: Context, text: String): Notification =
            NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
                .setContentTitle("LifeOS")
                .setContentText(text)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(Notify.open(ctx, null))
                .build()
    }
}

/** Every 15 minutes: restart the link if Android stopped it, and set alarms for what's coming. */
class Backstop(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        LiveLinkService.start(applicationContext)
        Alarms.refresh(applicationContext)
        return Result.success()
    }
}

/** After a reboot or an app update, start the link again before the app is next opened. */
class LiveLinkBoot : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                LiveLinkService.start(context)
                Thread { Alarms.refresh(context) }.start()
            }
        }
    }
}
