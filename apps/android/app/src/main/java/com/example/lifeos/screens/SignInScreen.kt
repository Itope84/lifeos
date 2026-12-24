package com.example.lifeos.screens

import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import kotlinx.coroutines.launch
import com.example.lifeos.R
import com.example.lifeos.ui.Dim
import com.example.lifeos.ui.Field
import com.example.lifeos.ui.P
import com.example.lifeos.ui.Pill
import com.example.lifeos.ui.PillKind
import com.example.lifeos.ui.T
import com.example.lifeos.ui.tap

/** Scans a LifeOS QR code (Add a device on another phone) with Google's scanner; no camera permission needed. */
fun scanQr(ctx: android.content.Context, onLink: (Uri) -> Unit, onError: (String) -> Unit) {
  val opts = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
  GmsBarcodeScanning.getClient(ctx, opts).startScan()
    .addOnSuccessListener { b ->
      val raw = b.rawValue ?: ""
      if (raw.startsWith("lifeos://")) onLink(Uri.parse(raw)) else onError("That QR code isn't a LifeOS one.")
    }
    .addOnFailureListener { onError(it.message ?: "The scanner couldn't start.") }
}

/** First run: scan the QR from a phone that's set up, or enter a code. */
@Composable
fun SignInScreen() {
  val session = LocalSession.current
  val ctx = LocalContext.current
  val scope = rememberCoroutineScope()
  var code by remember { mutableStateOf("") }
  var server by remember { mutableStateOf(session.server) }
  var showServer by remember { mutableStateOf(false) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  fun go() {
    if (busy || code.isBlank()) return
    // An invite link pasted in (lifeos://enrol?…): the outside sign-up, which works from anywhere.
    if (code.trim().startsWith("lifeos://enrol")) {
      scope.launch { session.enrolFrom(android.net.Uri.parse(code.trim())) }
      return
    }
    busy = true
    error = null
    scope.launch {
      try { session.signIn(code, server) } catch (e: Exception) { error = e.message }
      busy = false
    }
  }
  Column(
    Modifier.fillMaxSize().background(P.canvas).statusBarsPadding().imePadding().padding(24.dp),
    verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
  ) {
    Image(painterResource(R.mipmap.ic_launcher_foreground), null, Modifier.size(72.dp))
    T("Sign in to LifeOS", 28, FontWeight.Bold)
    T("On a phone or computer that's already set up, open Settings, then Add a device, and scan its QR code here. Or paste an invite link (lifeos://enrol…) below. A code from People only works at home or on Tailscale.", 16, color = P.ink3, line = 23)
    Pill("Scan QR code", icon = Icons.Outlined.QrCodeScanner) {
      scanQr(ctx, { l -> scope.launch { session.enrolFrom(l) } }, { error = it })
    }
    if (session.enrolling) Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
      CircularProgressIndicator(Modifier.size(18.dp), color = P.ink3, strokeWidth = 2.dp)
      T("Setting up this phone…", 15, color = P.ink2)
    }
    session.enrolError?.let { Dim(it, P.red) }
    Field(code, { code = it }, "Code or invite link", keyboard = KeyboardType.Ascii, mono = true) { go() }
    if (showServer) Field(server, { server = it }, "Server", keyboard = KeyboardType.Uri)
    else T("Change server", 13, color = P.ink3, modifier = Modifier.tap { showServer = true })
    error?.let { Dim(it, P.red) }
    Box(
      Modifier.fillMaxWidth().background(P.accent.copy(alpha = if (code.isBlank() || busy) 0.55f else 1f), CircleShape).tap(code.isNotBlank() && !busy) { go() }.padding(vertical = 14.dp),
      contentAlignment = Alignment.Center,
    ) {
      if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = P.onAccent, strokeWidth = 2.dp)
      else T("Sign in", 16, FontWeight.SemiBold, color = P.onAccent)
    }
    Spacer(Modifier.size(40.dp))
  }
}
