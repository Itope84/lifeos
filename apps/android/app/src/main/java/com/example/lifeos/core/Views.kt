package com.example.lifeos.core

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.concurrent.Executors

// Views: small live screens the agent makes, each for one job (packages/shared, apps/server/src/views, LiveViews.swift).

/** How a view looks in the gallery: one of the person's, or one ready to add. */
@Serializable
data class ViewLook(
  val id: String,
  val name: String,
  val job: String = "",
  val glyph: Int = 0x20,
  val tint: String = "#8f8d88",
  /** Its picture is blurred, and the phone's app switcher doesn't show it. */
  @SerialName("private") val hidden: Boolean = false,
  // The person's own.
  val version: Int = 0,
  val ready: Boolean = false,
  val building: Boolean = false,
  val step: String? = null,
  val isNew: Boolean = false,
  val chatId: String? = null,
  val starter: String? = null,
  val stopped: String? = null,
  /** Ready to add: apps to connect first. */
  val needs: List<String> = emptyList(),
)

@Serializable data class ViewGallery(val views: List<ViewLook> = emptyList(), val starters: List<ViewLook> = emptyList())

@Serializable data class ViewAbility(val id: String, val app: String = "", val label: String = "", val level: String = "")

@Serializable data class ViewCan(val reads: List<ViewAbility> = emptyList(), val actions: List<ViewAbility> = emptyList())

@Serializable
data class ViewPage(
  val recipe: JsonObject,
  val doc: String,
  val hash: String,
  val can: ViewCan = ViewCan(),
  // A version waiting to be kept.
  val note: String? = null,
  val changes: List<String> = emptyList(),
)

@Serializable data class ViewPref(val key: String, val value: JsonElement? = null, val text: String = "")

@Serializable
data class ViewDetail(
  val view: ViewLook,
  val current: ViewPage? = null,
  val draft: ViewPage? = null,
  val rev: Int = 0,
  val state: JsonObject = JsonObject(emptyMap()),
  val prefs: List<ViewPref> = emptyList(),
  val canUndo: Boolean = false,
  /** The agent's last words in the view's chat. */
  val said: String? = null,
  /** The chats its items have, by the item's key. The page reads them; nothing here does. */
  val chats: JsonObject = JsonObject(emptyMap()),
)

/** One of a view's chats. */
@Serializable data class ViewThread(val id: String, val title: String, val last: String? = null, val updatedAt: String = "", val busy: Boolean = false)

/** The notebook a view's chats share; nothing is in it yet without `updatedAt`. */
@Serializable data class ViewNote(val id: String, val title: String = "", val notes: Int = 0, val updatedAt: String? = null)

/** `main` is the one that makes and changes the view. */
@Serializable data class ViewChats(val chats: List<ViewThread> = emptyList(), val main: ViewThread? = null, val note: ViewNote)

/** What came of a button that opens a chat (or of opening one). `draft` is left in the chat's box to change first. */
@Serializable
data class ViewChatStart(
  val status: String, val message: String? = null, val chatId: String? = null, val title: String? = null, val draft: String? = null,
)

/** A read's answer, as the server gives it. */
@Serializable data class ViewRead(val state: String, val at: String? = null, val data: JsonElement? = null, val message: String? = null)

@Serializable data class ViewSheet(val title: String, val app: String = "", val rows: List<List<String>> = emptyList())

@Serializable
data class ViewResult(
  val status: String,
  val message: String = "",
  val data: JsonElement? = null,
  val token: String? = null,
  val sheet: ViewSheet? = null,
)

/**
 * What the phone keeps of each view so it opens at once, with or without a signal: its page, the answers the recipe
 * says may be shown when old, its record, and its picture for the gallery. Gone on sign-out.
 */
object ViewCache {
  /** One writer, so two saves close together land in order. */
  val writer = Executors.newSingleThreadExecutor()

  private fun root(ctx: Context) = File(ctx.filesDir, "views")
  fun file(ctx: Context, id: String, name: String) = File(File(root(ctx), id.replace(Regex("[^\\w-]"), "_")), name)

  inline fun <reified T> read(ctx: Context, id: String, name: String): T? =
    try { Net.json.decodeFromString<T>(file(ctx, id, name).readText()) } catch (_: Exception) { null }

  inline fun <reified T> write(ctx: Context, id: String, name: String, v: T) {
    val text = Net.json.encodeToString(v)
    put(ctx, id, name) { it.writeText(text) }
  }

  /** Written beside and moved into place, so a half-written file is never read. */
  fun put(ctx: Context, id: String, name: String, fill: (File) -> Unit) {
    writer.execute {
      try {
        val f = file(ctx, id, name)
        f.parentFile?.mkdirs()
        val part = File(f.path + ".part")
        fill(part)
        part.renameTo(f)
      } catch (_: Exception) {}
    }
  }

  fun picture(ctx: Context, id: String, dark: Boolean): Bitmap? {
    val names = if (dark) listOf("dark.jpg", "light.jpg") else listOf("light.jpg", "dark.jpg")
    return names.firstNotNullOfOrNull { BitmapFactory.decodeFile(file(ctx, id, it).path) }
  }

  fun setPicture(ctx: Context, id: String, dark: Boolean, img: Bitmap) =
    put(ctx, id, if (dark) "dark.jpg" else "light.jpg") { f -> f.outputStream().use { img.compress(Bitmap.CompressFormat.JPEG, 82, it) } }

  fun forget(ctx: Context, id: String) { writer.execute { file(ctx, id, "x").parentFile?.deleteRecursively() } }
  fun clear(ctx: Context) { writer.execute { root(ctx).deleteRecursively() } }

  /** Views deleted elsewhere leave nothing here. */
  fun prune(ctx: Context, keep: Set<String>) {
    writer.execute { root(ctx).listFiles()?.filter { it.name != "_" && it.name !in keep }?.forEach { it.deleteRecursively() } }
  }

  /** A ready one's picture, drawn from made-up answers. */
  suspend fun starter(ctx: Context, id: String, dark: Boolean): Bitmap? {
    val f = File(ctx.cacheDir, "starter-$id-${if (dark) "dark" else "light"}.jpg")
    if (!f.exists()) {
      // Its own part: two tiles (or a tile and its sheet) may want the same one at once.
      val part = File.createTempFile("starter", ".part", ctx.cacheDir)
      try {
        Net.download("/api/views/starters/$id/picture${if (dark) "?dark=1" else ""}", part)
        part.renameTo(f)
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        return null
      } finally { part.delete() }
    }
    return withContext(Dispatchers.IO) { BitmapFactory.decodeFile(f.path) }
  }
}
