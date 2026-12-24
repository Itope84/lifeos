package com.example.lifeos.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import com.example.lifeos.R

/** LifeOS colours: the web app's "Original" palette (apps/app/src/lib/theme.ts), light and dark. */
@Immutable
data class Palette(
  val canvas: Color, val surface: Color, val card: Color, val tint: Color, val select: Color, val rule: Color,
  val border: Color, val ruleStrong: Color, val side: Color, val ink: Color, val ink2: Color, val ink3: Color,
  val ink4: Color, val accent: Color, val onAccent: Color, val link: Color, val hot: Color, val hotBorder: Color,
  val green: Color, val amber: Color, val red: Color, val dark: Boolean,
  /** Signals: firm ink borders and a hard offset shadow on what matters most. */
  val signals: Boolean = false,
  val hardShadow: Color = Color.Transparent,
) {
  val borderWidth get() = if (signals) 1.5f else 1f
  val cardRadius get() = if (signals) 18 else 16
}

/** The web's two styles (apps/app/src/lib/theme.ts): Original, and Signals. */
fun palette(dark: Boolean, signals: Boolean): Palette {
  val base = if (dark) Dark else Light
  if (!signals) return base
  return if (dark) base.copy(border = c(0x5e5c56), hot = c(0x33251f), hotBorder = c(0x7a6c62), signals = true, hardShadow = c(0x0b0b0a))
  else base.copy(border = c(0x1d1d1b), hot = c(0xf3e9e5), hotBorder = c(0x1d1d1b), signals = true, hardShadow = c(0x1d1d1b))
}

private fun c(hex: Long) = Color(0xFF000000 or hex)

val Light = Palette(
  canvas = c(0xfaf9f7), surface = c(0xffffff), card = c(0xffffff), tint = c(0xf0ede9), select = c(0xebe5df),
  rule = c(0xe8e4df), border = c(0xe0dbd5), ruleStrong = c(0xd3cec8), side = c(0xf3f1ee), ink = c(0x1d1d1b),
  ink2 = c(0x3a3936), ink3 = c(0x6b6a66), ink4 = c(0x8f8d88), accent = c(0xc0582f), onAccent = c(0xffffff),
  link = c(0x9a3d1e), hot = c(0xf6ede9), hotBorder = c(0xe6d3ca), green = c(0x3f7d5f), amber = c(0xa8701f),
  red = c(0xb84444), dark = false,
)

val Dark = Palette(
  canvas = c(0x161614), surface = c(0x1f1f1c), card = c(0x22221f), tint = c(0x2a2925), select = c(0x33312c),
  rule = c(0x2c2c28), border = c(0x3a3935), ruleStrong = c(0x45443f), side = c(0x1b1b19), ink = c(0xeceae4),
  ink2 = c(0xcfccc5), ink3 = c(0xa3a19a), ink4 = c(0x8a887f), accent = c(0xe07a52), onAccent = c(0x1a0e08),
  link = c(0xe8916c), hot = c(0x2e2420), hotBorder = c(0x4a3d35), green = c(0x8db5a1), amber = c(0xe0a75e),
  red = c(0xe07070), dark = true,
)

val LocalPalette = staticCompositionLocalOf { Dark }

/** Geist, the web's fallback face (bundled, free), for the interface and reading; Geist Mono for code. */
object Fonts {
  val ui = FontFamily(
    Font(R.font.geist_regular, FontWeight.Normal),
    Font(R.font.geist_medium, FontWeight.Medium),
    Font(R.font.geist_semibold, FontWeight.SemiBold),
    Font(R.font.geist_bold, FontWeight.Bold),
  )
  val mono = FontFamily(Font(R.font.geist_mono_regular, FontWeight.Normal))
}

@Composable
fun LifeTheme(dark: Boolean, signals: Boolean = false, content: @Composable () -> Unit) {
  CompositionLocalProvider(LocalPalette provides palette(dark, signals), content = content)
}
