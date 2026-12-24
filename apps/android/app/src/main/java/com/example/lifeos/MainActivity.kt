package com.example.lifeos

import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.example.lifeos.core.Session
import com.example.lifeos.device.LiveLinkService
import com.example.lifeos.device.PhoneBrowser
import com.example.lifeos.device.Prefs
import com.example.lifeos.screens.AppRoot
import com.example.lifeos.ui.LifeTheme

/** The one activity: the Compose app, links from notifications and QR codes, and the phone browser's home. */
class MainActivity : AppCompatActivity() {
  lateinit var session: Session
  /** A link waiting for the screens (lifeos://chat/…, lifeos://enrol?…). */
  var link by mutableStateOf<android.net.Uri?>(null)
  /** Light, dark or the phone's setting (Settings › This device). */
  var appearance by mutableStateOf("system")
  /** "original" or "signals". */
  var look by mutableStateOf("original")
  private var browser: PhoneBrowser? = null

  override fun onCreate(saved: Bundle?) {
    super.onCreate(saved)
    enableEdgeToEdge()
    session = Session(this)
    appearance = Prefs(this).string("appearance", "system")
    look = Prefs(this).string("look", "original")
    link = intent?.data
    setContent {
      val dark = when (appearance) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
      // Status and navigation bar icons follow the app's own look, not just the phone's.
      LaunchedEffect(dark) {
        val bars = if (dark) SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
          else SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(bars, bars)
      }
      LifeTheme(dark, look == "signals") { AppRoot(this) }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    intent.data?.let { link = it }
  }

  fun chooseAppearance(v: String) {
    appearance = v
    Prefs(this).putString("appearance", v)
  }

  fun chooseStyle(v: String) {
    look = v
    Prefs(this).putString("look", v)
  }

  /** The agents' phone browser: built once, connected while the app is in front. */
  fun browser(): PhoneBrowser = browser ?: PhoneBrowser(this, Prefs(this)).also { browser = it; it.attach() }

  override fun onStart() {
    super.onStart()
    com.example.lifeos.device.TodayWidget.refresh(this)
    if (session.signedIn) {
      LiveLinkService.start(this)
      browser().start()
    }
    if (Build.VERSION.SDK_INT >= 33 && session.signedIn) askNotifications()
  }

  override fun onStop() {
    super.onStop()
    com.example.lifeos.device.TodayWidget.refresh(this)
    browser?.onAppPause()
  }

  override fun onDestroy() {
    browser?.destroy()
    browser = null
    super.onDestroy()
  }

  fun askNotifications() {
    if (Build.VERSION.SDK_INT >= 33 && !com.example.lifeos.device.Notify.hasPermission(this))
      requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 41)
  }
}
