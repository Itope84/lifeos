package com.example.lifeos.device

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Where the LifeOS server is and this device's sign-in token. The token is encrypted with a key that lives in the
 * Android Keystore (it never leaves the phone's secure hardware), so a backup or a copied prefs file is useless.
 */
class Prefs(ctx: Context) {
  private val sp = ctx.applicationContext.getSharedPreferences("lifeos", Context.MODE_PRIVATE)

  /** The home address (Tailscale / home Wi-Fi). */
  fun serverUrl(): String = sp.getString("serverUrl", "") ?: ""
  /** The outside address, once this phone has a client certificate. */
  fun outside(): String = sp.getString("outside", "") ?: ""
  fun token(): String = sp.getString("tokenEnc", null)?.let { decrypt(it) } ?: ""

  fun set(server: String, token: String) {
    sp.edit().putString("serverUrl", server).putString("tokenEnc", if (token.isBlank()) null else encrypt(token)).apply()
  }

  fun setOutside(url: String?) = sp.edit().putString("outside", url).apply()

  fun string(key: String, fallback: String = ""): String = sp.getString(key, fallback) ?: fallback
  fun putString(key: String, value: String?) = sp.edit().putString(key, value).apply()

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build(),
    )
    return gen.generateKey()
  }

  private fun encrypt(s: String): String {
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    c.init(Cipher.ENCRYPT_MODE, key())
    return Base64.encodeToString(c.iv + c.doFinal(s.toByteArray()), Base64.NO_WRAP)
  }

  private fun decrypt(s: String): String? = try {
    val raw = Base64.decode(s, Base64.NO_WRAP)
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
    String(c.doFinal(raw, 12, raw.size - 12))
  } catch (_: Exception) {
    null
  }

  private companion object {
    const val ALIAS = "lifeos-token"
  }
}
