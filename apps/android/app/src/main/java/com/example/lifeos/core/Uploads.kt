package com.example.lifeos.core

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import kotlinx.serialization.Serializable
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody

/** A file waiting to go with the next message. */
data class Pending(val id: Long = System.nanoTime(), val name: String, val mime: String, val data: ByteArray)

object Uploads {
  private const val MOST = 30 * 1024 * 1024

  /** Reads a picked file (photo, document) into memory with its name and type. */
  fun read(ctx: Context, uri: Uri): Pending? = try {
    val cr = ctx.contentResolver
    val name = cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst()) c.getString(0) else null
    } ?: uri.lastPathSegment ?: "file"
    val mime = cr.getType(uri) ?: "application/octet-stream"
    val data = cr.openInputStream(uri)?.use { it.readBytes() } ?: return null
    Pending(name = name, mime = mime, data = data)
  } catch (_: Exception) {
    null
  }

  /** The same for a note: at most 30 MB, and a photo as something every browser can draw (HEIC becomes a JPEG). */
  fun forNote(ctx: Context, uri: Uri): Pending {
    val size = try { ctx.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0 } catch (_: Exception) { 0 }
    if (size > MOST) throw NetError(413, "That file is over 30 MB.")
    val p = read(ctx, uri) ?: throw NetError(0, "Couldn’t read that file.")
    if (p.data.size > MOST) throw NetError(413, "${p.name} is over 30 MB.")
    if (!Regex("image/(heic|heif|avif)").matches(p.mime)) return p
    return try {
      val pic = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(p.data))) { d, _, _ -> d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE }
      val out = ByteArrayOutputStream()
      pic.compress(Bitmap.CompressFormat.JPEG, 90, out)
      Pending(name = "${p.name.substringBeforeLast('.')}.jpg", mime = "image/jpeg", data = out.toByteArray())
    } catch (_: Exception) { p }
  }

  /** POST /api/uploads as multipart, field `file`; the returned id is claimed by the next message. */
  suspend fun upload(p: Pending): Upload = Net.json.decodeFromString(post("/api/uploads", p))

  @Serializable private data class NoteText(val text: String)

  /** Puts a file in a note ("mine/garden"), at its end; the note's new text. */
  suspend fun attach(note: String, p: Pending): String = Net.json.decodeFromString<NoteText>(post("/api/notebooks/$note/files", p)).text

  private suspend fun post(path: String, p: Pending): String {
    val body = MultipartBody.Builder().setType(MultipartBody.FORM)
      .addFormDataPart("file", p.name.replace("\"", "'"), p.data.toRequestBody(p.mime.toMediaType()))
      .build()
    return Net.send("POST", path, body)
  }

  fun size(n: Int) = when {
    n < 1024 -> "$n B"
    n < 1_048_576 -> "${n / 1024} KB"
    else -> "%.1f MB".format(n / 1_048_576.0)
  }
}
