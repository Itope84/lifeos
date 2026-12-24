package com.example.lifeos.device

import com.example.lifeos.R

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** The phone's own notifications: the browser needing the person, alarms, and the always-on link. */
object Notify {
    const val NEEDS_YOU = "needs_you"
    private const val BROWSER_ID = 4101

    fun hasPermission(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun channel(ctx: Context, id: String, name: String, importance: Int) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(id) == null) nm.createNotificationChannel(NotificationChannel(id, name, importance))
    }

    /** Opens the app (at a chat when there is one). */
    fun open(ctx: Context, chatId: String?) = openLink(ctx, chatId?.takeIf { it.isNotBlank() }?.let { "lifeos://chat/$it" })

    fun openLink(ctx: Context, link: String?): PendingIntent {
        val intent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
            if (link != null) data = Uri.parse(link)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        } ?: Intent()
        return PendingIntent.getActivity(ctx, (link ?: "").hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun notifyBrowser(ctx: Context, title: String, text: String, chatId: String? = null) {
        if (!hasPermission(ctx)) return
        channel(ctx, NEEDS_YOU, "Needs you", NotificationManager.IMPORTANCE_HIGH)
        val body = text.replace(Regex("\\s+"), " ").trim().take(160).ifBlank { "Open LifeOS to continue." }
        try {
            NotificationManagerCompat.from(ctx).notify(BROWSER_ID,
                NotificationCompat.Builder(ctx, NEEDS_YOU)
                    .setSmallIcon(R.drawable.ic_stat_lifeos)
                    .setContentTitle(title).setContentText(body)
                    .setContentIntent(open(ctx, chatId)).setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH).build())
        } catch (_: SecurityException) {}
    }

    fun clearBrowser(ctx: Context) {
        try { NotificationManagerCompat.from(ctx).cancel(BROWSER_ID) } catch (_: Exception) {}
    }
}
