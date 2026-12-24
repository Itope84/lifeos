package com.example.lifeos.core

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.example.lifeos.device.Prefs
import java.io.ByteArrayOutputStream
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Principal
import java.security.PrivateKey
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import javax.net.ssl.X509ExtendedKeyManager

/**
 * This phone's client certificate for reaching LifeOS from outside home (the outside address sits behind a Cloudflare
 * rule that needs one). The private key is made in the Android Keystore and never leaves it: the server only sees a
 * certificate signing request, which Cloudflare signs. Mirrors the iPhone's ClientCert.swift.
 */
object ClientCert {
  private const val ALIAS = "lifeos-client"
  private const val PEM = "clientCert"

  private fun ks() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  /** A fresh EC P-256 key (replacing any earlier one). */
  fun newKey() {
    ks().takeIf { it.containsAlias(ALIAS) }?.deleteEntry(ALIAS)
    val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
    gen.initialize(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_NONE)
        .build(),
    )
    gen.generateKeyPair()
  }

  /** A PEM certificate signing request for the key, with [name] as the common name. */
  fun csr(name: String): String {
    val k = ks()
    val pub = k.getCertificate(ALIAS).publicKey.encoded // SubjectPublicKeyInfo, DER
    val key = k.getKey(ALIAS, null) as PrivateKey
    val cn = seq(set(seq(oid(byteArrayOf(0x55, 0x04, 0x03)) + tlv(0x0C, name.toByteArray()))))
    val info = seq(tlv(0x02, byteArrayOf(0)) + cn + pub + byteArrayOf(0xA0.toByte(), 0x00))
    val sig = Signature.getInstance("SHA256withECDSA").run { initSign(key); update(info); sign() }
    val algo = seq(oid(byteArrayOf(0x2A, 0x86.toByte(), 0x48, 0xCE.toByte(), 0x3D, 0x04, 0x03, 0x02)))
    val der = seq(info + algo + tlv(0x03, byteArrayOf(0) + sig))
    val b64 = Base64.encodeToString(der, Base64.NO_WRAP).chunked(64).joinToString("\n")
    return "-----BEGIN CERTIFICATE REQUEST-----\n$b64\n-----END CERTIFICATE REQUEST-----\n"
  }

  fun store(ctx: Context, pem: String) {
    parse(pem) ?: throw NetError(0, "The certificate came back unreadable.")
    Prefs(ctx).putString(PEM, pem)
  }

  fun installed(ctx: Context): Boolean = Prefs(ctx).string(PEM).isNotBlank() && ks().containsAlias(ALIAS)

  fun remove(ctx: Context) {
    Prefs(ctx).putString(PEM, null)
    try { ks().deleteEntry(ALIAS) } catch (_: Exception) {}
  }

  private fun parse(pem: String): X509Certificate? = try {
    CertificateFactory.getInstance("X.509").generateCertificate(pem.byteInputStream()) as X509Certificate
  } catch (_: Exception) {
    null
  }

  /** Answers Cloudflare's request for a client certificate (only the outside address asks). */
  class KeyManager(private val ctx: Context) : X509ExtendedKeyManager() {
    private fun cert() = Prefs(ctx).string(PEM).takeIf { it.isNotBlank() }?.let { parse(it) }
    override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) =
      if (cert() != null) ALIAS else null
    override fun getCertificateChain(alias: String?): Array<X509Certificate>? = cert()?.let { arrayOf(it) }
    override fun getPrivateKey(alias: String?): PrivateKey? = try { ks().getKey(ALIAS, null) as? PrivateKey } catch (_: Exception) { null }
    override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?) = if (cert() != null) arrayOf(ALIAS) else null
    override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null
    override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
    override fun chooseEngineClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, engine: javax.net.ssl.SSLEngine?) =
      chooseClientAlias(keyType, issuers, null)
  }

  // Just enough DER for a PKCS#10 request.
  private fun tlv(tag: Int, body: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    out.write(tag)
    val n = body.size
    when {
      n < 0x80 -> out.write(n)
      n < 0x100 -> { out.write(0x81); out.write(n) }
      else -> { out.write(0x82); out.write(n shr 8); out.write(n and 0xFF) }
    }
    out.write(body)
    return out.toByteArray()
  }
  private fun seq(b: ByteArray) = tlv(0x30, b)
  private fun set(b: ByteArray) = tlv(0x31, b)
  private fun oid(b: ByteArray) = tlv(0x06, b)
}

/** The key and certificate chain, for web views answering a client-certificate request. */
object ClientCertKeys {
  fun get(ctx: Context): Pair<PrivateKey, Array<X509Certificate>>? {
    val km = ClientCert.KeyManager(ctx)
    val chain = km.getCertificateChain("") ?: return null
    val key = km.getPrivateKey("") ?: return null
    return key to chain
  }
}
