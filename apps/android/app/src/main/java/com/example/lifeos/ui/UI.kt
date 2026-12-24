package com.example.lifeos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.ImeAction
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToLong

// The web app's building blocks (apps/app/src/components/ui.tsx), drawn natively: the same as the iPhone's UI.swift.

val P: Palette @Composable get() = LocalPalette.current

fun style(size: Int, weight: FontWeight = FontWeight.Medium, color: Color = Color.Unspecified, family: FontFamily = Fonts.ui, line: TextUnit = TextUnit.Unspecified, tracking: TextUnit = TextUnit.Unspecified) =
  TextStyle(fontFamily = family, fontSize = size.sp, fontWeight = weight, color = color, lineHeight = line, letterSpacing = tracking)

/** Plain text in the app's face. */
@Composable
fun T(
  text: String,
  size: Int = 16,
  weight: FontWeight = FontWeight.Normal,
  color: Color = P.ink,
  modifier: Modifier = Modifier,
  lines: Int = Int.MAX_VALUE,
  family: FontFamily = Fonts.ui,
  line: Int? = null,
  tracking: Double? = null,
) = Text(
  text, modifier, style = style(size, weight, color, family, line?.sp ?: TextUnit.Unspecified, tracking?.sp ?: TextUnit.Unspecified),
  maxLines = lines, overflow = TextOverflow.Ellipsis,
)

/** Dim body text (14, ink4). */
@Composable
fun Dim(text: String, color: Color = P.ink4, modifier: Modifier = Modifier) = T(text, 14, color = color, modifier = modifier, line = 20)

/** Clickable without the Material ripple (the web's flat look). */
fun Modifier.tap(enabled: Boolean = true, onClick: () -> Unit): Modifier = this.then(
  if (!enabled) Modifier else Modifier.clickable(interactionSource = MutableInteractionSource(), indication = null, onClick = onClick),
)

/** A hairline under the element. */
fun Modifier.hairline(color: Color, top: Boolean = false, width: Float = 1f) = drawBehind {
  val y = if (top) 0f else size.height - width / 2
  drawLine(color, Offset(0f, y), Offset(size.width, y), width)
}

/** The page: top bar, then content scrolling at 22 dp margins with 28 between blocks. */
@Composable
fun Screen(bar: @Composable () -> Unit, content: LazyListScope.() -> Unit) {
  Column(Modifier.fillMaxSize().background(P.canvas)) {
    bar()
    LazyColumn(
      Modifier.fillMaxSize(),
      contentPadding = PaddingValues(start = 22.dp, end = 22.dp, top = 20.dp, bottom = 140.dp),
      verticalArrangement = Arrangement.spacedBy(28.dp),
      content = content,
    )
  }
}

/** "Home  Fri 4 Dec            ⚙". */
@Composable
fun TopBar(title: String, sub: String? = null, onBack: (() -> Unit)? = null, backLabel: String = "Back", right: @Composable RowScope.() -> Unit = {}) {
  Row(
    Modifier.fillMaxWidth().height(52.dp).background(P.canvas).hairline(P.rule).padding(horizontal = 22.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    if (onBack != null) {
      Icon(Icons.AutoMirrored.Outlined.ArrowBack, backLabel, tint = P.ink2, modifier = Modifier.size(22.dp).tap(onClick = onBack))
    }
    // A long title gives way to what's on the right rather than pushing it off the screen.
    Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
      T(title, 17, FontWeight.Medium, lines = 1, modifier = Modifier.weight(3f, fill = false))
      if (sub != null) T(sub, 16, color = P.ink3, lines = 1, modifier = Modifier.weight(2f, fill = false))
    }
    right()
  }
}

/** An icon button in the top bar. */
@Composable
fun BarIcon(icon: ImageVector, label: String, onClick: () -> Unit) =
  Icon(icon, label, tint = P.ink3, modifier = Modifier.size(22.dp).tap(onClick = onClick))

/** A word link in the top bar ("New note"). */
@Composable
fun BarLink(label: String, enabled: Boolean = true, onClick: () -> Unit) =
  T(label, 16, FontWeight.SemiBold, color = P.ink3, modifier = Modifier.tap(enabled, onClick))

/** The big greeting: bold 30, tight. */
@Composable
fun TitleText(text: String) = T(text, 30, FontWeight.Bold, tracking = -0.8, line = 36)

/** "WAITING ON YOU  (2)". */
@Composable
fun SectionBlock(title: String, count: Int? = null, right: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      T(title.uppercase(), 12, FontWeight.Bold, tracking = 2.2)
      if (count != null && count > 0) {
        Box(Modifier.heightIn(min = 22.dp).widthIn(min = 22.dp).border(1.5.dp, P.ink3, CircleShape).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
          T("$count", 12, FontWeight.Bold)
        }
      }
      Spacer(Modifier.weight(1f))
      right()
    }
    content()
  }
}

/** A card. [hot] is the one thing that matters most (tinted, shadowed); [mute] steps back. */
@Composable
fun CardBox(hot: Boolean = false, mute: Boolean = false, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
  val shape = RoundedCornerShape(P.cardRadius.dp)
  val hard = P.hardShadow
  val signals = P.signals
  Column(
    modifier.fillMaxWidth()
      .then(
        if (hot && signals) Modifier.drawBehind {
          val r = androidx.compose.ui.geometry.CornerRadius(18.dp.toPx())
          drawRoundRect(hard, topLeft = Offset(4.dp.toPx(), 4.dp.toPx()), size = size, cornerRadius = r)
        } else if (hot) Modifier.shadow(1.dp, shape) else Modifier,
      )
      .background(if (mute) Color.Transparent else if (hot) P.hot else P.card, shape)
      .border(P.borderWidth.dp, if (hot) P.hotBorder else P.border, shape)
      .padding(vertical = 14.dp, horizontal = 16.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
    content = content,
  )
}

enum class PillKind { Primary, Soft, Outline, Plain, Danger }

/** Pill buttons: primary (accent), soft (accent outline), outline, plain (words only), danger. */
@Composable
fun Pill(label: String, kind: PillKind = PillKind.Primary, icon: ImageVector? = null, small: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
  val color = when (kind) {
    PillKind.Primary -> P.onAccent
    PillKind.Soft -> P.accent
    PillKind.Danger -> P.red
    PillKind.Plain -> P.ink3
    PillKind.Outline -> P.ink
  }
  val stroke = when (kind) { PillKind.Soft -> P.accent; PillKind.Outline -> P.border; else -> Color.Transparent }
  Row(
    Modifier
      .clip(CircleShape)
      .background(if (kind == PillKind.Primary) P.accent else Color.Transparent, CircleShape)
      .border(1.5.dp, stroke, CircleShape)
      .tap(enabled, onClick)
      .padding(vertical = if (small) 7.dp else 10.dp, horizontal = if (kind == PillKind.Plain) 8.dp else if (small) 14.dp else 18.dp)
      .then(if (enabled) Modifier else Modifier.background(Color.Transparent)),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    val c = if (enabled) color else color.copy(alpha = 0.5f)
    if (icon != null) Icon(icon, null, tint = c, modifier = Modifier.size(16.dp))
    T(label, if (small) 14 else 15, FontWeight.SemiBold, color = c, lines = 1)
  }
}

/** A square tick box. */
@Composable
fun CheckBox(on: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
  val shape = RoundedCornerShape(6.dp)
  Box(
    modifier.size(22.dp).background(if (on) P.accent else Color.Transparent, shape).border(1.5.dp, if (on) P.accent else P.ink3, shape).tap(onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    if (on) Icon(Icons.Outlined.Check, "Done", tint = P.onAccent, modifier = Modifier.size(14.dp))
  }
}

/** Choices in a row (Active | Done | All). */
@Composable
fun <K> Segments(options: List<Pair<K, String>>, value: K, onChange: (K) -> Unit) {
  Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    for ((k, label) in options) {
      T(
        label, 14, FontWeight.Medium, color = if (value == k) P.ink else P.ink4,
        modifier = Modifier.clip(CircleShape).background(if (value == k) P.select else Color.Transparent).tap { onChange(k) }.padding(vertical = 6.dp, horizontal = 14.dp),
      )
    }
  }
}

/** A list row: title with its age on the right, then a dim line or two; a hairline under it. */
@Composable
fun ListRow(
  title: String,
  at: String? = null,
  detail: String? = null,
  detailLines: Int = 1,
  titleLines: Int = 1,
  dot: Color? = null,
  onClick: (() -> Unit)? = null,
  extra: @Composable ColumnScope.() -> Unit = {},
) {
  Column(
    Modifier.fillMaxWidth().hairline(P.rule, width = 1f).then(if (onClick != null) Modifier.tap(onClick = onClick) else Modifier).padding(vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(3.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      if (dot != null) Box(Modifier.size(8.dp).background(dot, CircleShape))
      T(title, 16, lines = titleLines, modifier = Modifier.weight(1f))
      if (at != null) T(ago(at), 14, color = P.ink4)
    }
    extra()
    if (!detail.isNullOrEmpty()) T(detail, 14, color = P.ink4, lines = detailLines, line = 20)
  }
}

/** "+ New note". */
@Composable
fun AddLink(label: String, onClick: () -> Unit) =
  T("+ $label", 15, FontWeight.SemiBold, color = P.accent, modifier = Modifier.tap(onClick = onClick).padding(vertical = 4.dp))

/** A label with a line or two under it and a switch on the right. */
@Composable
fun ToggleRow(title: String, about: String? = null, state: String? = null, on: Boolean, set: (Boolean) -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
      T(title, 16)
      if (about != null) T(about, 13, color = P.ink3, line = 18)
      if (state != null) T(state, 13, color = P.ink2)
    }
    Switch(
      on, set,
      colors = SwitchDefaults.colors(checkedTrackColor = P.accent, checkedThumbColor = P.onAccent, uncheckedTrackColor = P.select, uncheckedThumbColor = P.ink3, uncheckedBorderColor = P.border),
    )
  }
}

/** A text field in the web's raised style. */
@Composable
fun Field(
  value: String,
  onChange: (String) -> Unit,
  placeholder: String,
  secure: Boolean = false,
  keyboard: KeyboardType = KeyboardType.Text,
  mono: Boolean = false,
  modifier: Modifier = Modifier,
  onSubmit: () -> Unit = {},
) {
  TextField(
    value, onChange,
    modifier = modifier.fillMaxWidth(),
    placeholder = { T(placeholder, 16, color = P.ink4) },
    textStyle = style(16, FontWeight.Normal, P.ink, if (mono) Fonts.mono else Fonts.ui),
    singleLine = true,
    visualTransformation = if (secure) PasswordVisualTransformation() else VisualTransformation.None,
    keyboardOptions = KeyboardOptions(keyboardType = keyboard, imeAction = ImeAction.Done, autoCorrectEnabled = false),
    keyboardActions = KeyboardActions(onDone = { onSubmit() }),
    shape = RoundedCornerShape(12.dp),
    colors = TextFieldDefaults.colors(
      focusedContainerColor = P.tint, unfocusedContainerColor = P.tint, focusedIndicatorColor = Color.Transparent,
      unfocusedIndicatorColor = Color.Transparent, cursorColor = P.accent, focusedTextColor = P.ink, unfocusedTextColor = P.ink,
    ),
  )
}

/** "13h", "4d", "22 Nov": the web's ago(). */
fun ago(iso: String): String {
  val t = try { Instant.parse(iso) } catch (_: Exception) { return "" }
  val m = ((System.currentTimeMillis() - t.toEpochMilli()) / 60_000.0).roundToLong()
  if (m < 1) return "now"
  if (m < 60) return "${m}m"
  val h = (m / 60.0).roundToLong()
  if (h < 24) return "${h}h"
  val d = (h / 24.0).roundToLong()
  if (d < 7) return "${d}d"
  return DateTimeFormatter.ofPattern("d MMM", Locale.UK).format(t.atZone(ZoneId.systemDefault()))
}

/** "claude-sonnet-5-5" → "Sonnet 5.5". */
fun shortModel(model: String): String {
  // "gpt-6.2-sol@medium" → "GPT 6.2 Sol".
  Regex("^gpt-([\\d.]+)-(\\w+)(@\\w+)?$").find(model)?.let { m ->
    return "GPT ${m.groupValues[1]} ${m.groupValues[2].replaceFirstChar { it.uppercase() }}"
  }
  val last = model.split("/").last().replace("claude-", "")
  val parts = last.split("-")
  val name = parts.firstOrNull() ?: return model
  return "${name.replaceFirstChar { it.uppercase() }} ${parts.drop(1).take(2).joinToString(".")}".trim()
}
