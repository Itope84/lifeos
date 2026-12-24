package com.example.lifeos.core

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.graphics.drawable.IconCompat
import com.example.lifeos.MainActivity
import com.example.lifeos.R

/** The views used most, under a long press on the app's icon (and draggable onto the home screen from there). */
object ViewShortcuts {
  private var last: List<Triple<String, String, String>>? = null

  fun set(ctx: Context, views: List<ViewLook>) {
    val top = views.filter { it.version > 0 }.take(4)
    val now = top.map { Triple(it.id, it.name, "${it.tint}${it.glyph}") }
    if (now == last) return
    last = now
    try {
      ShortcutManagerCompat.setDynamicShortcuts(ctx, top.mapIndexed { i, v ->
        ShortcutInfoCompat.Builder(ctx, "view-${v.id}")
          .setShortLabel(v.name).setRank(i).setIcon(icon(ctx, v))
          .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse("lifeos://view/${v.id}"), ctx, MainActivity::class.java))
          .build()
      })
    } catch (_: Exception) {} // Some launchers have none.
  }

  /** The view's own icon, white on its colour. */
  private fun icon(ctx: Context, v: ViewLook): IconCompat {
    val side = (108 * ctx.resources.displayMetrics.density).toInt()
    val b = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
    val c = Canvas(b)
    c.drawColor(try { Color.parseColor(v.tint) } catch (_: Exception) { Color.GRAY })
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      typeface = ResourcesCompat.getFont(ctx, R.font.phosphor_fill)
      color = Color.WHITE
      textSize = side * 0.4f
      textAlign = Paint.Align.CENTER
    }
    c.drawText(String(Character.toChars(v.glyph)), side / 2f, side / 2f - (p.ascent() + p.descent()) / 2, p)
    return IconCompat.createWithAdaptiveBitmap(b)
  }
}
