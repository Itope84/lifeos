package com.example.lifeos.core

import android.content.Context

/**
 * What you've typed in a writing box but not sent, kept on this phone only (text, not attachments) so leaving a
 * screen doesn't lose it. One draft per box (`home`, `chat:<id>`, …) and per person: the key carries a hash of the
 * sign-in, so another person signing in on this phone sees their own. Mirrors Drafts.swift and lib/drafts.ts.
 */
object Drafts {
  private fun prefs(ctx: Context) = ctx.getSharedPreferences("drafts", Context.MODE_PRIVATE)
  private fun key(box: String) = "${Integer.toHexString(Net.token().hashCode())}.$box"

  fun get(ctx: Context, box: String?): String =
    box?.let { prefs(ctx).getString(key(it), null) } ?: ""

  fun put(ctx: Context, box: String?, text: String) {
    if (box == null) return
    val e = prefs(ctx).edit()
    if (text.isBlank()) e.remove(key(box)) else e.putString(key(box), text)
    e.apply()
  }
}

/** A passage as a markdown quote, added to what's already typed, ready for the question ("Ask in chat"). */
fun addQuote(text: String, quote: String): String {
  val q = quote.trim().lines().joinToString("\n") { "> $it".trimEnd() }
  val head = text.trimEnd()
  return (if (head.isEmpty()) "" else "$head\n\n") + q + "\n\n"
}
