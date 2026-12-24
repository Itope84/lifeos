package com.example.lifeos.device

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** The phone's location for the Mac, when it asks (over the live link): one fix, posted to /api/location. Used for
 *  "where am I", weather where you are, and "tell me when I'm near…" watches (the Mac asks every 10 minutes while
 *  there are any). Platform LocationManager only, no Play services. Nothing is kept on the phone. */
object PhoneLocation {
    private const val NOTIF_ID = 7401
    private const val ASK_EVERY_MS = 6 * 3600_000L
    @Volatile private var lastAskAt = 0L
    private val http by lazy { OkHttpClient.Builder().callTimeout(15, TimeUnit.SECONDS).build() }
    private val pool = Executors.newSingleThreadExecutor()

    fun hasForeground(ctx: Context): Boolean =
        ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun hasBackground(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 29 ||
            ctx.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** The Mac asked (request [id]): answer off the main thread. */
    fun answer(ctx: Context, id: String) {
        val app = ctx.applicationContext
        pool.execute {
            val front = LiveLinkService.inFront(app)
            val missing = when {
                !hasForeground(app) -> "foreground"
                !front && !hasBackground(app) -> "background"
                else -> null
            }
            if (missing != null) {
                askByNotification(app, background = missing == "background")
                post(app, JSONObject().put("id", id).put("error", "permission_needed"))
                return@execute
            }
            val fix = currentFix(app, 15_000)
            post(app, if (fix == null) JSONObject().put("id", id).put("error", "no_fix") else fixJson(fix).put("id", id))
        }
    }

    private fun fixJson(l: Location): JSONObject = JSONObject()
        .put("lat", l.latitude).put("lon", l.longitude)
        .put("accuracy", if (l.hasAccuracy()) l.accuracy.toDouble() else JSONObject.NULL)
        .put("fixAt", if (l.time > 0) l.time else System.currentTimeMillis())

    /** One fix: a fresh one within [timeoutMs], else the newest Android already has. Null without permission. */
    fun currentFix(ctx: Context, timeoutMs: Long): Location? {
        if (!hasForeground(ctx)) return null
        val lm = ctx.getSystemService(LocationManager::class.java) ?: return null
        val names = buildList {
            if (Build.VERSION.SDK_INT >= 31) add(LocationManager.FUSED_PROVIDER)
            add(LocationManager.GPS_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
        }.filter { p -> try { p in lm.allProviders && lm.isProviderEnabled(p) } catch (_: Exception) { false } }
        val provider = names.firstOrNull()
        var got: Location? = null
        if (provider != null) {
            val latch = CountDownLatch(1)
            try {
                if (Build.VERSION.SDK_INT >= 30) {
                    lm.getCurrentLocation(provider, CancellationSignal(), Executors.newSingleThreadExecutor()) { l -> got = l; latch.countDown() }
                } else {
                    @Suppress("DEPRECATION")
                    lm.requestSingleUpdate(provider, { l -> got = l; latch.countDown() }, Looper.getMainLooper())
                }
                latch.await(timeoutMs, TimeUnit.MILLISECONDS)
            } catch (_: SecurityException) { return null } catch (_: Exception) { /* fall back below */ }
        }
        if (got != null) return got
        return try {
            lm.allProviders.mapNotNull { p -> try { lm.getLastKnownLocation(p) } catch (_: Exception) { null } }.maxByOrNull { it.time }
        } catch (_: Exception) { null }
    }

    private fun post(ctx: Context, body: JSONObject) {
        val prefs = Prefs(ctx)
        val base = prefs.serverUrl().trimEnd('/')
        if (base.isBlank()) return
        try {
            val req = Request.Builder().url("$base/api/location")
                .header("Authorization", "Bearer " + prefs.token())
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().close()
        } catch (_: Exception) { /* the Mac keeps the last fix */ }
    }

    /** "Allow location" notification, at most every six hours. */
    private fun askByNotification(ctx: Context, background: Boolean) {
        val now = System.currentTimeMillis()
        if (now - lastAskAt < ASK_EVERY_MS || !Notify.hasPermission(ctx)) return
        lastAskAt = now
        Notify.channel(ctx, Notify.NEEDS_YOU, "Needs you", NotificationManager.IMPORTANCE_HIGH)
        val pi = PendingIntent.getActivity(
            ctx, NOTIF_ID,
            Intent(ctx, LocationPermissionActivity::class.java).putExtra(LocationPermissionActivity.EXTRA_BACKGROUND, background)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val text = if (background) "Something is watching for where you are while LifeOS is closed. Tap to allow location all the time."
            else "LifeOS asked where you are. Tap to allow location."
        try {
            NotificationManagerCompat.from(ctx).notify(NOTIF_ID, NotificationCompat.Builder(ctx, Notify.NEEDS_YOU)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("Allow location for LifeOS")
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build())
        } catch (_: SecurityException) {}
    }
}

/** Asks for location: Android's own prompt first, then (for watches with the app closed) "Allow all the time",
 *  which Android only offers on its settings screen. Invisible otherwise; finishes when done. */
class LocationPermissionActivity : Activity() {
    private val wantBackground get() = intent.getBooleanExtra(EXTRA_BACKGROUND, false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        when {
            !PhoneLocation.hasForeground(this) -> requestPermissions(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), REQ_FOREGROUND)
            wantBackground && !PhoneLocation.hasBackground(this) -> explainBackground()
            else -> finish()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
        if (requestCode == REQ_FOREGROUND && granted && wantBackground && !PhoneLocation.hasBackground(this)) explainBackground()
        else finish()
    }

    private fun explainBackground() {
        AlertDialog.Builder(this)
            .setTitle("Location while LifeOS is closed")
            .setMessage("\"Tell me when I'm near…\" and weather where you are need location while LifeOS is in the background. " +
                "On the next screen choose \"Allow all the time\". You can turn it off there any time.")
            .setPositiveButton("Continue") { _, _ ->
                requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), REQ_BACKGROUND)
            }
            .setNegativeButton("Not now") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }

    companion object {
        const val EXTRA_BACKGROUND = "background"
        private const val REQ_FOREGROUND = 51
        private const val REQ_BACKGROUND = 52
    }
}
