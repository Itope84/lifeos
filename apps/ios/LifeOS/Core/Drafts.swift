import Foundation

/// What you've typed in a writing box but not sent, kept on this phone only (text, not attachments) so leaving a
/// screen doesn't lose it. One draft per box (`home`, `chat:<id>`, …) and per person: the key carries a hash of the
/// sign-in, so another person signing in on this phone sees their own. Mirrors Drafts.kt and lib/drafts.ts.
enum Drafts {
  private static func key(_ box: String, _ token: String?) -> String {
    // djb2: stable across launches (Swift's own hashValue isn't).
    var h: UInt32 = 5381
    for b in (token ?? "").utf8 { h = (h &* 33) ^ UInt32(b) }
    return "draft.\(String(h, radix: 16)).\(box)"
  }

  static func get(_ box: String?, token: String?) -> String {
    guard let box else { return "" }
    return UserDefaults.standard.string(forKey: key(box, token)) ?? ""
  }

  static func put(_ box: String?, token: String?, _ text: String) {
    guard let box else { return }
    if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      UserDefaults.standard.removeObject(forKey: key(box, token))
    } else {
      UserDefaults.standard.set(text, forKey: key(box, token))
    }
  }
}

/// A passage as a markdown quote, added to what's already typed, ready for the question ("Ask in chat").
func addQuote(_ text: String, _ quote: String) -> String {
  let q = quote.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", omittingEmptySubsequences: false)
    .map { "> \($0)".trimmingCharacters(in: .whitespaces) }.joined(separator: "\n")
  let head = text.replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression)
  return (head.isEmpty ? "" : head + "\n\n") + q + "\n\n"
}
