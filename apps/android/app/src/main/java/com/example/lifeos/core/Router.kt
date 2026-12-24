package com.example.lifeos.core

import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

enum class AppTab { Home, Chats, Views, Learn, Notebooks }

/** Somewhere a stack can push to. */
sealed interface Route {
  data class Chat(val id: String) : Route
  data object NewChat : Route
  data class Note(val scope: String, val slug: String) : Route
  data object Settings : Route
  data class SettingsPage(val id: String) : Route
  data object Ops : Route
  /** The files gallery; with a chat, that chat's files. */
  data class Files(val chat: String? = null) : Route
  /** The agents' Chrome on the Mac, live (the web's /browser page). */
  data class MacBrowser(val open: String? = null) : Route
  /** Any page of the web app, drawn without its shell (Ops, the Mac browser from a link). */
  data class Web(val title: String, val path: String) : Route
}

/**
 * Which tab is showing and what's pushed on each (Router.swift). Links from notifications and the widget land here.
 *
 * A sheet over a view has a router of its own ([overView]): chats, notes and files push onto the sheet's stack, so the
 * view stays under them. Anything else leaves through [leave] (null: only close the sheet).
 */
class Router(val overView: String? = null, start: Route? = null, private val leave: (Uri?) -> Unit = {}) {
  var tab by mutableStateOf(AppTab.Home)
  /** The view that's open, over everything. */
  var view by mutableStateOf<String?>(null)
  /** A note just made ("private/x"): it opens in its text, ready to write. */
  var writing: String? = null
  private val stacks = AppTab.entries.associateWith { mutableStateListOf<Route>() }

  private val over = mutableStateListOf<Route>().apply { if (start != null) add(start) }

  fun stack(t: AppTab = tab) = if (overView != null) over else stacks.getValue(t)
  fun top(): Route? = stack().lastOrNull()

  fun popToRoot(t: AppTab) = stack(t).clear()
  fun push(r: Route) { stack().add(r) }
  fun close() = leave(null)
  fun back(): Boolean {
    val s = stack()
    if (s.isEmpty()) { if (overView != null) close(); return false }
    s.removeAt(s.lastIndex)
    return true
  }

  fun openNote(id: String) {
    val r = note(id) ?: return
    if (overView == null) { tab = AppTab.Notebooks; stack().clear() }
    push(r)
  }

  fun open(uri: Uri) {
    if (uri.scheme != "lifeos") return
    val parts = listOf(uri.host ?: "") + uri.pathSegments
    if (overView != null) {
      when {
        parts[0] == "note" -> openNote(parts.drop(1).joinToString("/"))
        parts[0] == "chat" && parts.size > 1 -> push(Route.Chat(parts[1]))
        parts[0] == "view" && parts.getOrNull(1) == overView -> close()
        else -> leave(uri)
      }
      return
    }
    if (parts.first() == "view" && parts.size > 1) {
      tab = AppTab.Views
      stack().clear()
      view = parts[1]
      return
    }
    // Anything else is under an open view.
    view = null
    when (parts.first()) {
      "home" -> { tab = AppTab.Home; stack().clear() }
      "chats" -> { tab = AppTab.Chats; stack().clear() }
      "views" -> { tab = AppTab.Views; stack().clear() }
      "files" -> { tab = AppTab.Home; stack().clear(); stack().add(Route.Files()) }
      "learn" -> { tab = AppTab.Learn; stack().clear() }
      "notebooks" -> { tab = AppTab.Notebooks; stack().clear() }
      "note" -> openNote(parts.drop(1).joinToString("/"))
      "chat" -> if (parts.size > 1) { tab = AppTab.Chats; stack().clear(); stack().add(Route.Chat(parts[1])) }
      "browser" -> push(Route.MacBrowser(uri.getQueryParameter("open")))
    }
  }

  companion object {
    /** "mine/garden", "mine/garden~tools" or "mine/garden/tools" → the note. */
    fun note(id: String): Route.Note? {
      val p = id.split("/").filter { it.isNotEmpty() }
      return if (p.size == 2 || p.size == 3) Route.Note(p[0], p.drop(1).joinToString("~")) else null
    }
  }
}
