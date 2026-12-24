package com.example.lifeos.device

import android.content.Context

/** Where the LifeOS server is and this device's sign-in token, set by the app when it signs in. */
class Prefs(ctx: Context) {
    private val sp = ctx.getSharedPreferences("lifeos", Context.MODE_PRIVATE)
    fun serverUrl(): String = sp.getString("serverUrl", "") ?: ""
    fun token(): String = sp.getString("token", "") ?: ""
    fun set(server: String, token: String) {
        sp.edit().putString("serverUrl", server).putString("token", token).apply()
    }
}
