package com.example.lifeos.screens

import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.Serializable
import kotlin.coroutines.resume
import com.example.lifeos.ui.Fonts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.example.lifeos.core.Approval
import com.example.lifeos.core.Net
import com.example.lifeos.core.SecretAnswer
import com.example.lifeos.core.SecretAsk
import com.example.lifeos.core.SecretSummary
import com.example.lifeos.ui.CheckBox
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.Field
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind
import com.example.lifeos.ui.T
import com.example.lifeos.ui.hairline
import com.example.lifeos.ui.tap

/** The fields of each kind of secret (as the server's SECRET_KINDS), with autofill hints for saved cards. */
private class SecretField(
  val key: String,
  val label: String,
  val placeholder: String = "",
  val secure: Boolean = false,
  val keyboard: KeyboardType = KeyboardType.Text,
  val content: ContentType? = null,
  val optional: Boolean = false,
)

private fun secretFields(kind: String) = if (kind == "personal_info") listOf(
  SecretField("first_name", "First name", content = ContentType.PersonFirstName),
  SecretField("last_name", "Last name", content = ContentType.PersonLastName),
  SecretField("date_of_birth", "Date of birth", "DD/MM/YYYY", content = ContentType.BirthDateFull),
  SecretField("email", "Email", keyboard = KeyboardType.Email, content = ContentType.EmailAddress),
  SecretField("phone", "Phone", keyboard = KeyboardType.Phone, content = ContentType.PhoneNumber),
  SecretField("address_line1", "Address", content = ContentType.AddressStreet),
  SecretField("address_line2", "Address line 2", content = ContentType.AddressAuxiliaryDetails, optional = true),
  SecretField("town", "Town or city", content = ContentType.AddressLocality),
  SecretField("county", "County", content = ContentType.AddressRegion, optional = true),
  SecretField("postcode", "Postcode", content = ContentType.PostalCode),
  SecretField("country", "Country", content = ContentType.AddressCountry),
  SecretField("vehicle_registration", "Car registration", "AB12 CDE"),
) else if (kind == "payment_card") listOf(
  SecretField("name", "Name on card", content = ContentType.PersonFullName),
  SecretField("number", "Card number", keyboard = KeyboardType.Number, content = ContentType.CreditCardNumber),
  SecretField("expiry", "Expiry", "MM/YY", content = ContentType.CreditCardExpirationDate),
  SecretField("cvc", "Security code", keyboard = KeyboardType.NumberPassword, content = ContentType.CreditCardSecurityCode),
  SecretField("postcode", "Billing postcode (if asked)", content = ContentType.PostalCode, optional = true),
) else listOf(
  SecretField("username", "Email or username", keyboard = KeyboardType.Email, content = ContentType.Username),
  SecretField("password", "Password", secure = true, keyboard = KeyboardType.Password, content = ContentType.Password),
)

/**
 * An agent's ask for a card or a sign-in: pick a saved one or type it. Giving it approves the payment or sign-in;
 * the agent never sees the values (LifeOS types them into the page on the named site).
 */
@Composable
fun SecretForm(a: Approval, ask: SecretAsk) {
  val store = LocalStore.current
  val scope = rememberCoroutineScope()
  val card = ask.kind == "payment_card"
  val personal = ask.kind == "personal_info"
  var picked by remember(a.id) { mutableStateOf(ask.saved.firstOrNull()?.id) }
  val values = remember(a.id) { mutableStateMapOf<String, String>() }
  var save by remember(a.id) { mutableStateOf(false) }
  var sent by remember(a.id) { mutableStateOf(false) }
  var error by remember(a.id) { mutableStateOf<String?>(null) }
  // All asked-for fields when typing new; for saved personal details, only what they lack.
  val asked = secretFields(ask.kind).filter { ask.fields?.contains(it.key) ?: true }
  val have = ask.saved.firstOrNull { it.id == picked }?.fields
  val fields = when {
    picked == null -> asked
    personal && have != null -> asked.filter { it.key !in have }
    else -> emptyList()
  }
  val ready = fields.all { it.optional || !values[it.key].isNullOrBlank() }

  fun give() {
    sent = true
    error = null
    val typed = fields.associate { it.key to (values[it.key] ?: "") }
    val body = SecretAnswer(savedId = picked, values = typed, save = save)
    scope.launch {
      try {
        Net.fire("POST", "/api/approvals/${a.id}/secret", body)
        store.approvals.removeAll { it.id == a.id }
      } catch (e: Exception) { error = e.message; sent = false }
    }
  }

  T(a.chatTitle.uppercase(), 12, FontWeight.Bold, color = P.ink4, tracking = 1.2)
  T("${if (card) "Pay" else if (personal) "Give your details to" else "Sign in to"} ${ask.site}${ask.amount?.let { " · $it" } ?: ""}", 16, FontWeight.Medium)
  T(ask.reason, 14, color = P.ink2, line = 20)
  if (ask.saved.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    ask.saved.forEach { s -> Choice(s.label, picked == s.id) { picked = s.id } }
    Choice(if (card) "Another card" else if (personal) "Other details" else "Another sign-in", picked == null) { picked = null }
  }
  if (fields.isNotEmpty()) {
    if (picked != null) Dim("Not saved yet:")
    fields.forEach { f ->
      Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        T(f.label, 13, color = P.ink3)
        Field(
          values[f.key] ?: "", { values[f.key] = it }, f.placeholder, secure = f.secure, keyboard = f.keyboard,
          modifier = f.content?.let { ct -> Modifier.semantics { contentType = ct } } ?: Modifier,
        )
      }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      CheckBox(save) { save = !save }
      T("${if (picked == null) "Save for next time" else "Add to the saved details"} (in the Mac’s Keychain)", 15, FontWeight.Normal, color = P.ink2, modifier = Modifier.tap { save = !save })
    }
  }
  error?.let { Dim(it, P.red) }
  Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Pill(if (card) "Approve${ask.amount?.let { " $it" } ?: ""}" else if (personal) "Approve" else "Approve sign-in", small = true, enabled = !sent && ready) { give() }
    Pill("No", PillKind.Plain, small = true, enabled = !sent) {
      sent = true
      scope.launch { try { store.decide(a, "no") } catch (e: Exception) { error = e.message; sent = false } }
    }
  }
  T(
    "The agent never sees these. LifeOS types them into ${ask.site} only, for this one ${if (card) "payment" else if (personal) "form" else "sign-in"}.",
    13, FontWeight.Normal, color = P.ink3,
  )
}

@Composable
private fun Choice(label: String, on: Boolean, onClick: () -> Unit) {
  Row(
    Modifier.fillMaxWidth().background(if (on) P.select else P.tint, RoundedCornerShape(12.dp)).tap(onClick = onClick)
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Box(
      Modifier.size(16.dp).border(2.dp, if (on) P.accent else P.ink4, CircleShape)
        .background(if (on) P.accent else P.tint, CircleShape),
    )
    T(label, 15, FontWeight.Normal)
  }
}

/** The phone's own lock (fingerprint, face or PIN) before a saved secret is shown. */
private suspend fun confirmIdentity(ctx: Context, title: String): Boolean = suspendCancellableCoroutine { cont ->
  val cancel = CancellationSignal()
  cont.invokeOnCancellation { cancel.cancel() }
  val b = BiometricPrompt.Builder(ctx).setTitle(title)
  if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(
    BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL,
  ) else @Suppress("DEPRECATION") b.setDeviceCredentialAllowed(true)
  try {
    b.build().authenticate(cancel, ctx.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { if (cont.isActive) cont.resume(true) }
      override fun onAuthenticationError(code: Int, msg: CharSequence) { if (cont.isActive) cont.resume(false) }
    })
  } catch (_: Exception) { if (cont.isActive) cont.resume(false) }
}

@Serializable private data class Revealed(val values: Map<String, String> = emptyMap())
@Serializable private data class EditBody(val values: Map<String, String>, val site: String? = null)

/**
 * Settings › Cards and sign-ins: what's saved for agents, with View, Edit and Forget. The values stay in the Mac's
 * Keychain; seeing or changing them asks for the phone's lock first (the server refuses from the Mac itself).
 */
@Composable
fun SecretsPage() {
  val scope = rememberCoroutineScope()
  val ctx = LocalContext.current
  var list by remember { mutableStateOf<List<SecretSummary>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var openId by remember { mutableStateOf<String?>(null) }
  var editing by remember { mutableStateOf(false) }
  val values = remember { mutableStateMapOf<String, String>() }
  var site by remember { mutableStateOf("") }
  suspend fun load() {
    try { list = Net.get("/api/secrets") } catch (e: Exception) { error = e.message }
  }
  fun close() { openId = null; values.clear() }
  fun show(s: SecretSummary, edit: Boolean) {
    error = null
    scope.launch {
      if (!confirmIdentity(ctx, "Show ${s.label}")) return@launch
      try {
        val got: Revealed = Net.get("/api/secrets/${s.id}/values")
        values.clear(); values.putAll(got.values)
        site = s.site ?: ""
        openId = s.id; editing = edit
      } catch (e: Exception) { error = e.message }
    }
  }
  LaunchedEffect(Unit) { load() }
  DisposableEffect(Unit) { onDispose { values.clear() } }
  Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Dim("When an agent needs to pay, sign in or fill in your details, it asks here with the site and amount. You pick one of these or type a new one, and that approves it. LifeOS types it into that site only; the agent never sees it. Virtual cards with a limit are a good fit.")
    error?.let { Dim(it, P.red) }
    if (list?.isEmpty() == true) Dim("Nothing saved yet.")
    list?.forEach { s ->
      Column(
        Modifier.fillMaxWidth().hairline(P.rule).padding(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            T(s.label, 16, FontWeight.Normal)
            T(if (s.kind == "payment_card") "Card" else if (s.kind == "login") "Sign-in" else "Personal details", 13, FontWeight.Normal, color = P.ink3)
          }
          val viewing = openId == s.id && !editing
          Pill(if (viewing) "Hide" else "View", PillKind.Plain, small = true) { if (viewing) close() else show(s, false) }
          Pill("Edit", PillKind.Plain, small = true) { show(s, true) }
          Pill("Forget", PillKind.Plain, small = true) {
            scope.launch {
              try { Net.fire("DELETE", "/api/secrets/${s.id}"); if (openId == s.id) close(); load() } catch (e: Exception) { error = e.message }
            }
          }
        }
        if (openId == s.id) {
          val fields = secretFields(s.kind)
          if (!editing) {
            s.site?.let { Line("Site", it) }
            fields.filter { !values[it.key].isNullOrEmpty() }.forEach { f -> Line(f.label, values[f.key] ?: "") }
          } else {
            if (s.kind == "login") Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
              T("Site", 13, color = P.ink3)
              Field(site, { site = it }, "")
            }
            fields.forEach { f ->
              Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                T(f.label + if (s.kind == "personal_info") " (optional)" else "", 13, color = P.ink3)
                Field(values[f.key] ?: "", { values[f.key] = it }, "", secure = f.secure, keyboard = f.keyboard)
              }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              Pill("Save", small = true) {
                scope.launch {
                  try {
                    list = Net.call("PUT", "/api/secrets/${s.id}", EditBody(values.toMap(), if (s.kind == "login") site else null))
                    close()
                  } catch (e: Exception) { error = e.message }
                }
              }
              Pill("Cancel", PillKind.Plain, small = true) { close() }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun Line(label: String, value: String) {
  Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    T(label, 14, FontWeight.Normal, color = P.ink3, modifier = Modifier.width(120.dp))
    SelectionContainer { T(value, 14, FontWeight.Normal, family = Fonts.mono) }
  }
}
