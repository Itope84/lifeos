package com.example.lifeos.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.webkit.ClientCertRequest
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.example.lifeos.core.ClientCertKeys
import com.example.lifeos.core.Net

/**
 * A page of the web app inside this app (Ops, the Mac browser), signed in with this phone's token and drawn without
 * the web's shell or title bar (see `inApp` in apps/app/src/lib/session.ts). Links elsewhere open in the browser.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebPage(path: String, modifier: Modifier = Modifier.fillMaxSize()) {
  val ctx = LocalContext.current
  val dark = P.dark
  val style = if (P.signals) "signals" else "original"
  val url = remember(path, dark, style) { "${Net.base()}$path#app=1&theme=${if (dark) "dark" else "light"}&style=$style&t=${Uri.encode(Net.token())}" }
  AndroidView(
    factory = { c ->
      WebView(c).apply {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        setBackgroundColor(android.graphics.Color.TRANSPARENT)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        webViewClient = object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
            if (req.url.host == Uri.parse(Net.base()).host) return false
            ctx.startActivity(Intent(Intent.ACTION_VIEW, req.url))
            return true
          }
          override fun onReceivedClientCertRequest(view: WebView, request: ClientCertRequest) {
            val k = ClientCertKeys.get(ctx)
            if (k != null) request.proceed(k.first, k.second) else request.ignore()
          }
        }
        loadUrl(url)
      }
    },
    modifier = modifier,
  )
}
