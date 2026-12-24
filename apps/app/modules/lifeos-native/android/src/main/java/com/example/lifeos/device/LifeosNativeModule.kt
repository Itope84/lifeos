package com.example.lifeos.device

import android.os.Handler
import android.os.Looper
import androidx.appcompat.app.AppCompatActivity
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * LifeOS's native side on Android, for the JS app: sign-in details for the native parts, and the phone browser
 * (an agent's browser tab in this app, driven from the server; see PhoneBrowser).
 */
class LifeosNativeModule : Module() {
    private val main = Handler(Looper.getMainLooper())
    private var browser: PhoneBrowser? = null

    private fun ctx() = appContext.reactContext ?: throw IllegalStateException("no context")
    private fun prefs() = Prefs(ctx())

    /** The browser lives in the current activity; built once, connected while the app is in front. */
    private fun browser(): PhoneBrowser? {
        val act = appContext.currentActivity as? AppCompatActivity ?: return null
        val b = browser
        if (b != null && b.activity === act) return b
        b?.destroy()
        return PhoneBrowser(act, Prefs(act)).also { browser = it; it.attach() }
    }

    override fun definition() = ModuleDefinition {
        Name("LifeosNative")
        Events("browser")

        Function("setSession") { server: String, token: String ->
            prefs().set(server, token)
            if (token.isNotBlank()) {
                LiveLinkService.start(ctx())
                Thread { Alarms.refresh(ctx()) }.start()
            } else LiveLinkService.stop(ctx())
            main.post { if (token.isNotBlank()) browser()?.start() else browser?.stop() }
        }

        /** Android 13+: ask for notifications (the link and alarms need them). */
        Function("askNotifications") {
            val act = appContext.currentActivity ?: return@Function false
            if (Notify.hasPermission(act)) return@Function true
            if (android.os.Build.VERSION.SDK_INT >= 33)
                act.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 41)
            false
        }

        /** Refresh exact alarms now (after a task with a time changes). */
        Function("refreshAlarms") {
            Thread { Alarms.refresh(ctx()) }.start()
        }

        /** Location access: "none", "foreground" (while using) or "always". */
        Function("locationAccess") {
            val c = ctx()
            when {
                !PhoneLocation.hasForeground(c) -> "none"
                PhoneLocation.hasBackground(c) -> "always"
                else -> "foreground"
            }
        }

        /** Ask for location (and, with [always], "Allow all the time"). */
        Function("askLocation") { always: Boolean ->
            val act = appContext.currentActivity ?: return@Function
            act.startActivity(android.content.Intent(act, LocationPermissionActivity::class.java)
                .putExtra(LocationPermissionActivity.EXTRA_BACKGROUND, always))
        }

        Function("openBrowser") {
            main.post { browser()?.open() }
        }

        OnActivityEntersForeground {
            if (prefs().token().isNotBlank()) LiveLinkService.start(ctx())
            main.post { if (prefs().token().isNotBlank()) browser()?.start() }
        }

        OnActivityEntersBackground {
            main.post { browser?.onAppPause() }
        }

        OnActivityDestroys {
            main.post { browser?.destroy(); browser = null }
        }
    }
}
