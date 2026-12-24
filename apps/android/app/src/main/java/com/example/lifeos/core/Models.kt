package com.example.lifeos.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

// The server's types (packages/shared/src/index.ts), kept in step with packages/api/lifeos.yaml and the iPhone's
// Models.swift.

@Serializable
data class Usage(
  val inputTokens: Long = 0,
  val outputTokens: Long = 0,
  val cacheReadTokens: Long? = null,
  val cacheWriteTokens: Long? = null,
  val costUsd: Double = 0.0,
  val turns: Int = 0,
)

@Serializable data class CourseProgress(val done: Int, val total: Int)

@Serializable
data class ChatSummary(
  val id: String,
  val title: String,
  val kind: String = "chat",
  val engine: String = "",
  val model: String = "",
  val trust: String = "normal",
  val cwd: String? = null,
  val status: String = "active",
  val outcome: String? = null,
  val createdAt: String = "",
  val updatedAt: String = "",
  val lastReply: String? = null,
  val shared: Boolean? = null,
  val busy: Boolean? = null,
  val waiting: Int? = null,
  val course: CourseProgress? = null,
  val usage: Usage = Usage(),
  /** How full the model's context was after the last turn. */
  val context: ContextFill? = null,
  /** Auto routing picks the model (null: the person picked one). */
  val auto: AutoRoute? = null,
  /** The chat that proposed this one (New chat block). */
  val parent: ChatLink? = null,
  /** Chats started from this one. */
  val spawned: List<ChatLink> = emptyList(),
  /** The view it was opened from. */
  val view: ViewLink? = null,
) {
  /** The model as its chip shows it: "Auto · Opus 5.5" when Auto routing picked it. */
  val modelLabel: String get() = (if (auto != null) "Auto · " else "") + com.example.lifeos.ui.shortModel(model)

  /** "62% full. " when known, for the Compact menu item. */
  val fullness: String get() = context?.takeIf { it.limit > 0 }?.let { "${Math.round(it.tokens * 100.0 / it.limit)}% full. " } ?: ""
}

@Serializable data class ViewLink(val id: String, val name: String, val key: String? = null)

@Serializable data class ContextFill(val tokens: Int, val limit: Int)

@Serializable data class ChatLink(val id: String, val title: String, val seen: String? = null)

@Serializable data class AutoRoute(val decided: Boolean = false, val tier: Int? = null, val kind: String? = null, val reason: String? = null, val label: AutoLabel? = null)

/** The person's correction of Auto ("Auto model: wrong choice"). */
@Serializable data class AutoLabel(val tier: Int, val wait: Boolean)

@Serializable data class ToolInfo(val name: String, val title: String, val status: String, val output: String? = null)

/** A file in a chat: what the agent made (artifacts/) or the person attached. */
@Serializable
data class Artifact(
  val chatId: String,
  val chatTitle: String = "",
  val path: String,
  val name: String,
  val kind: String = "other",
  val mime: String = "application/octet-stream",
  val size: Long = 0,
  val updatedAt: String = "",
)

@Serializable data class ChatFile(val name: String, val mime: String, val path: String? = null)

@Serializable
data class ChatItem(
  val id: String,
  val role: String,
  val text: String = "",
  val at: String = "",
  val engine: String? = null,
  val model: String? = null,
  val tool: ToolInfo? = null,
  val files: List<ChatFile>? = null,
)

@Serializable
data class Approval(
  val id: String,
  val chatId: String,
  val chatTitle: String = "",
  val action: String = "",
  val tool: String = "",
  val input: String = "",
  val reason: String? = null,
  val write: Boolean = false,
  val at: String = "",
  /** An agent asking for a card or a sign-in: answered with a form, not Allow. */
  val secret: SecretAsk? = null,
)

@Serializable
data class SecretSummary(
  val id: String,
  val kind: String,
  val label: String,
  val site: String? = null,
  val fields: List<String>? = null,
  val createdAt: String = "",
  val lastUsed: String? = null,
)

@Serializable
data class SecretAsk(
  val kind: String,
  val site: String,
  val reason: String = "",
  val amount: String? = null,
  val fields: List<String>? = null,
  val saved: List<SecretSummary> = emptyList(),
)

@Serializable
data class SecretAnswer(val savedId: String? = null, val values: Map<String, String>? = null, val save: Boolean = false)

@Serializable data class Person(val id: String, val name: String, val admin: Boolean = false, val shell: Boolean? = null)

@Serializable
data class HomeItem(
  val text: String,
  val detail: String? = null,
  val time: String? = null,
  val from: String? = null,
  val due: String? = null,
  val taskId: String? = null,
  val chatId: String? = null,
)

@Serializable
data class HomeBoard(
  val builtAt: String = "",
  val headline: String = "",
  val needsYou: List<HomeItem> = emptyList(),
  val today: List<HomeItem> = emptyList(),
  val pickUpNext: List<HomeItem> = emptyList(),
  val worthKnowing: List<HomeItem> = emptyList(),
)

@Serializable
data class TaskItem(
  val id: String,
  val text: String,
  val kind: String = "",
  val due: String? = null,
  val done: Boolean = false,
  val chatId: String? = null,
)

@Serializable
data class HomeData(
  val board: HomeBoard? = null,
  val tasks: List<TaskItem> = emptyList(),
  val building: Boolean = false,
  val homeChatId: String = "",
)

@Serializable data class WeatherNow(val temp: Double, val sky: String)
@Serializable data class WeatherToday(val min: Double, val max: Double, val rain: Int)
@Serializable data class WeatherPlace(val name: String)
@Serializable
data class Weather(val now: WeatherNow? = null, val today: WeatherToday? = null, val place: WeatherPlace? = null)

@Serializable
data class NoteSummary(
  val id: String,
  val scope: String,
  val slug: String,
  val title: String,
  val summary: String = "",
  val updatedAt: String = "",
  /** A sub-note: the notebook it's in ("mine/garden"). Its own slug is "garden~tools". */
  val parent: String? = null,
  /** A private notebook that won't open from here; the summary says why. */
  val locked: Boolean = false,
)

/** A note as its notebook, or a sub-note of it, names it. */
@Serializable data class NoteBrief(val id: String, val title: String, val updatedAt: String = "")

@Serializable data class OutlineItem(val n: Int, val title: String, val about: String? = null)
@Serializable data class Chapter(val n: Int, val title: String, val body: String)
@Serializable
data class Course(val intro: String = "", val outline: List<OutlineItem> = emptyList(), val chapters: List<Chapter> = emptyList(), val rest: String = "")

@Serializable
data class LearnState(
  val progress: Double? = null,
  val chaptersDone: List<Int>? = null,
  val goal: String? = null,
  val gaps: List<String>? = null,
  val audio: List<String>? = null,
)

@Serializable
data class PageData(
  val pages: List<String> = emptyList(),
  val name: String? = null,
  val text: String? = null,
  val learn: LearnState? = null,
  val course: Course? = null,
  val next: OutlineItem? = null,
)

@Serializable
data class ChatDetail(
  val chat: ChatSummary,
  val items: List<ChatItem> = emptyList(),
  val busy: Boolean = false,
  val approvals: List<Approval> = emptyList(),
)

@Serializable data class SearchHit(val where: String, val title: String, val snippet: String = "", val kind: String? = null, val at: String? = null)

@Serializable data class Upload(val id: String, val name: String = "", val mime: String = "", val size: Long = 0)

@Serializable data class Me(val person: Person, val settings: UserSettings)

@Serializable data class Browsers(val mac: Boolean = false, val phone: Boolean = false)

@Serializable data class Place(val name: String, val lat: Double, val lon: Double)

@Serializable data class Commute(val days: List<Int> = listOf(1, 2, 3, 4, 5), val leave: String = "08:00", val back: String = "17:30")

@Serializable
data class Briefing(
  val home: Place? = null,
  val work: Place? = null,
  val commute: Commute? = null,
  val news: List<String> = emptyList(),
)

@Serializable
data class UserSettings(
  val defaultEngine: String = "claude",
  val auto: Boolean = true,
  val defaults: Map<String, String> = emptyMap(),
  val homeModel: Map<String, String> = emptyMap(),
  val helperModel: Map<String, String> = emptyMap(),
  val briefing: Briefing = Briefing(),
  val backstop: Boolean = false,
  val dictationTidy: Boolean = true,
  /** Who reads aloud: emma, george or fable. */
  val voice: String = "emma",
  val compactAt: Int = 80,
  val browsers: Browsers = Browsers(),
  val look: String? = null,
)

/** One message on /api/events, read loosely (only the fields a type uses are there). */
@Serializable
data class ServerEvent(
  val type: String,
  val chatId: String? = null,
  val busy: Boolean? = null,
  val item: ChatItem? = null,
  val itemId: String? = null,
  val text: String? = null,
  val approval: Approval? = null,
  val id: String? = null,
  val viewId: String? = null,
  val step: String? = null,
)

typealias Json = JsonObject
