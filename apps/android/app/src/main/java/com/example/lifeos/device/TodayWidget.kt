package com.example.lifeos.device

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import com.example.lifeos.R
import com.example.lifeos.core.Net
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/**
 * Home at a glance (GET /api/widget), as on the iPhone. Small: the next thing and how many need you. Taller: the
 * headline and three to pick up (tap a task to tick it off). Large: also the first approval with Allow / No.
 * Refreshes about every 30 minutes, when the app comes and goes, and straight after a tick or a decision.
 */
class TodayWidget : AppWidgetProvider() {
  override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
    draw(ctx, mgr, ids, cached(ctx), fresh = true)
    val done = goAsync()
    Thread {
      try { fetch(ctx) } finally { done.finish() }
    }.start()
  }

  override fun onAppWidgetOptionsChanged(ctx: Context, mgr: AppWidgetManager, id: Int, options: Bundle) {
    draw(ctx, mgr, intArrayOf(id), cached(ctx), fresh = true)
  }

  override fun onReceive(ctx: Context, intent: Intent) {
    when (intent.action) {
      TICK, ALLOW, NO -> {
        val id = intent.getStringExtra("id") ?: return
        // Gone from the widget at once; then the server, then a fresh glance.
        cached(ctx)?.let { g ->
          if (intent.action == TICK) {
            val items = g.optJSONArray("items")
            if (items != null) for (i in items.length() - 1 downTo 0) {
              if (items.optJSONObject(i)?.optString("taskId") == id) items.remove(i)
            }
          } else {
            g.put("approval", JSONObject.NULL)
            g.put("needsYou", (g.optInt("needsYou") - 1).coerceAtLeast(0))
          }
          save(ctx, g)
          redraw(ctx, g, true)
        }
        val done = goAsync()
        Thread {
          try {
            val (method, path, body) = if (intent.action == TICK) Triple("PATCH", "/api/tasks/$id", JSONObject().put("done", true))
            else Triple("POST", "/api/approvals/$id", JSONObject().put("decision", if (intent.action == ALLOW) "once" else "no"))
            call(ctx, method, path, body)
            fetch(ctx)
          } catch (_: Exception) {
          } finally { done.finish() }
        }.start()
      }
      else -> super.onReceive(ctx, intent)
    }
  }

  companion object {
    const val TICK = "com.example.lifeos.widget.TICK"
    const val ALLOW = "com.example.lifeos.widget.ALLOW"
    const val NO = "com.example.lifeos.widget.NO"
    private const val CACHE = "widget.glance"

    /** From the app as it comes and goes (on a background thread). */
    fun refresh(ctx: Context) {
      if (ids(ctx).isEmpty()) return
      Thread { try { fetch(ctx) } catch (_: Exception) {} }.start()
    }

    private fun ids(ctx: Context): IntArray =
      AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, TodayWidget::class.java))

    private fun cached(ctx: Context): JSONObject? =
      Prefs(ctx).string(CACHE).takeIf { it.isNotBlank() }?.let { runCatching { JSONObject(it) }.getOrNull() }

    private fun save(ctx: Context, g: JSONObject) = Prefs(ctx).putString(CACHE, g.toString())

    private fun call(ctx: Context, method: String, path: String, body: JSONObject?): String {
      val token = Prefs(ctx).token()
      if (token.isBlank()) throw IllegalStateException("signed out")
      val req = Request.Builder().url("${Net.base()}$path").header("Authorization", "Bearer $token")
        .method(method, body?.toString()?.toRequestBody("application/json".toMediaType())).build()
      Net.http.newCall(req).execute().use { res ->
        if (!res.isSuccessful) throw IllegalStateException("LifeOS answered ${res.code}")
        return res.body?.string() ?: ""
      }
    }

    private fun fetch(ctx: Context) {
      val g = try { JSONObject(call(ctx, "GET", "/api/widget", null)) } catch (_: Exception) { null }
      if (g != null) save(ctx, g)
      redraw(ctx, g ?: cached(ctx), fresh = g != null)
    }

    private fun redraw(ctx: Context, g: JSONObject?, fresh: Boolean) {
      val list = ids(ctx)
      if (list.isNotEmpty()) draw(ctx, AppWidgetManager.getInstance(ctx), list, g, fresh)
    }

    private fun pending(ctx: Context, action: String, id: String): PendingIntent =
      PendingIntent.getBroadcast(
        ctx, (action + id).hashCode(),
        Intent(ctx, TodayWidget::class.java).setAction(action).putExtra("id", id),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    private fun open(ctx: Context, link: String): PendingIntent {
      val i = (ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()).apply {
        data = Uri.parse(link)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      return PendingIntent.getActivity(ctx, link.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun JSONObject.str(k: String): String? = optString(k).takeIf { has(k) && !isNull(k) && it.isNotBlank() }

    private fun draw(ctx: Context, mgr: AppWidgetManager, ids: IntArray, g: JSONObject?, fresh: Boolean) {
      val signedIn = Prefs(ctx).token().isNotBlank()
      for (id in ids) {
        val h = mgr.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
        val small = h < 150
        val large = h >= 300
        val v = RemoteViews(ctx.packageName, R.layout.lifeos_today_widget)
        v.setOnClickPendingIntent(R.id.today_root, open(ctx, "lifeos://home"))
        if (!signedIn || g == null) {
          v.setTextViewText(R.id.today_headline, if (signedIn) "LifeOS" else "Open LifeOS to sign in")
          for (x in listOf(R.id.today_needs, R.id.today_next_time, R.id.today_next, R.id.today_approval, R.id.today_items, R.id.today_stale))
            v.setViewVisibility(x, View.GONE)
          mgr.updateAppWidget(id, v)
          continue
        }
        val needs = g.optInt("needsYou")
        val next = g.optJSONObject("next")
        val items = g.optJSONArray("items")
        val first = items?.optJSONObject(0)
        val headline = g.str("headline") ?: "Today"
        v.setTextViewText(R.id.today_headline, if (small) (next?.str("time") ?: "Next") else headline)
        v.setTextColor(R.id.today_headline, if (small) 0xFFE07A52.toInt() else 0xFFECEAE4.toInt())
        v.setViewVisibility(R.id.today_needs, if (needs > 0) View.VISIBLE else View.GONE)
        v.setTextViewText(R.id.today_needs, if (small) "$needs" else "$needs need${if (needs == 1) "s" else ""} you")
        // The next timed thing: the whole small widget; a line on the bigger ones.
        val nextText = next?.str("text") ?: if (small) (first?.str("text") ?: "Nothing timed today") else null
        v.setViewVisibility(R.id.today_next_time, if (!small && next != null) View.VISIBLE else View.GONE)
        v.setTextViewText(R.id.today_next_time, next?.str("time") ?: "Next")
        v.setViewVisibility(R.id.today_next, if (nextText != null) View.VISIBLE else View.GONE)
        v.setTextViewText(R.id.today_next, nextText ?: "")
        val a = g.optJSONObject("approval")
        if (large && a != null) {
          val aid = a.optString("id")
          v.setViewVisibility(R.id.today_approval, View.VISIBLE)
          v.setTextViewText(R.id.today_approval_text, "${a.optString("action")} · ${a.optString("chatTitle")}\n${a.optString("input")}")
          v.setOnClickPendingIntent(R.id.today_allow, pending(ctx, ALLOW, aid))
          v.setOnClickPendingIntent(R.id.today_no, pending(ctx, NO, aid))
        } else v.setViewVisibility(R.id.today_approval, View.GONE)
        val rows = listOf(R.id.today_item0, R.id.today_item1, R.id.today_item2)
        v.setViewVisibility(R.id.today_items, if (small || items == null || items.length() == 0) View.GONE else View.VISIBLE)
        rows.forEachIndexed { n, row ->
          val it = items?.optJSONObject(n)
          if (it == null || small) { v.setViewVisibility(row, View.GONE); return@forEachIndexed }
          v.setViewVisibility(row, View.VISIBLE)
          val task = it.str("taskId")
          v.setTextViewText(row, "${if (task != null) "○" else "•"}  ${it.optString("text")}")
          v.setOnClickPendingIntent(row, when {
            task != null -> pending(ctx, TICK, task)
            it.str("chatId") != null -> open(ctx, "lifeos://chat/${it.optString("chatId")}")
            else -> open(ctx, "lifeos://home")
          })
        }
        v.setViewVisibility(R.id.today_stale, if (!fresh && large) View.VISIBLE else View.GONE)
        mgr.updateAppWidget(id, v)
      }
    }
  }
}
