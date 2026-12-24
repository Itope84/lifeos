import LocalAuthentication
import SwiftUI

/// The fields of each kind of secret (as the server's SECRET_KINDS), with the phone's autofill hints.
enum SecretKinds {
  struct FieldDef: Identifiable {
    let key: String
    let label: String
    var placeholder = ""
    var secure = false
    var keyboard: UIKeyboardType = .default
    var content: UITextContentType?
    var optional = false
    var id: String { key }
  }

  static func fields(_ kind: String) -> [FieldDef] {
    if kind == "personal_info" {
      return [
        FieldDef(key: "first_name", label: "First name", content: .givenName),
        FieldDef(key: "last_name", label: "Last name", content: .familyName),
        FieldDef(key: "date_of_birth", label: "Date of birth", placeholder: "DD/MM/YYYY", keyboard: .numbersAndPunctuation,
                 content: .birthdate),
        FieldDef(key: "email", label: "Email", keyboard: .emailAddress, content: .emailAddress),
        FieldDef(key: "phone", label: "Phone", keyboard: .phonePad, content: .telephoneNumber),
        FieldDef(key: "address_line1", label: "Address", content: .streetAddressLine1),
        FieldDef(key: "address_line2", label: "Address line 2", content: .streetAddressLine2, optional: true),
        FieldDef(key: "town", label: "Town or city", content: .addressCity),
        FieldDef(key: "county", label: "County", content: .addressState, optional: true),
        FieldDef(key: "postcode", label: "Postcode", content: .postalCode),
        FieldDef(key: "country", label: "Country", content: .countryName),
        FieldDef(key: "vehicle_registration", label: "Car registration", placeholder: "AB12 CDE"),
      ]
    }
    return kind == "payment_card"
      ? [
        FieldDef(key: "name", label: "Name on card", content: .creditCardName),
        FieldDef(key: "number", label: "Card number", keyboard: .numberPad, content: .creditCardNumber),
        FieldDef(key: "expiry", label: "Expiry", placeholder: "MM/YY", keyboard: .numbersAndPunctuation,
                 content: .creditCardExpiration),
        FieldDef(key: "cvc", label: "Security code", keyboard: .numberPad, content: .creditCardSecurityCode),
        FieldDef(key: "postcode", label: "Billing postcode (if asked)", content: .postalCode, optional: true),
      ]
      : [
        FieldDef(key: "username", label: "Email or username", keyboard: .emailAddress, content: .username),
        FieldDef(key: "password", label: "Password", secure: true, content: .password),
      ]
  }
}

/// An agent's ask for a card, a sign-in or personal details: pick a saved one or type it. Giving it approves the payment or
/// sign-in; the agent never sees the values (LifeOS types them into the page on the named site).
struct SecretForm: View {
  let approval: Approval
  let ask: SecretAsk
  @Environment(Store.self) private var store
  @State private var picked: String?
  @State private var started = false
  @State private var values: [String: String] = [:]
  @State private var save = false
  @State private var sent = false
  @State private var error: String?

  private var card: Bool { ask.kind == "payment_card" }
  private var personal: Bool { ask.kind == "personal_info" }
  private var typing: Bool { picked == nil }
  /// The fields to type: all asked for when typing new; for saved personal details, only what they lack.
  private var shown: [SecretKinds.FieldDef] {
    let asked = SecretKinds.fields(ask.kind).filter { ask.fields?.contains($0.key) ?? true }
    if typing { return asked }
    guard personal, let have = ask.saved.first(where: { $0.id == picked })?.fields else { return [] }
    return asked.filter { !have.contains($0.key) }
  }
  private var ready: Bool {
    shown.allSatisfy { $0.optional || !(values[$0.key] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(approval.chatTitle).font(Fonts.ui(12, .bold)).tracking(1.2).foregroundStyle(Palette.ink4).textCase(.uppercase)
      (Text(card ? "Pay " : personal ? "Give your details to " : "Sign in to ") + Text(ask.site).bold() + Text(ask.amount.map { " · \($0)" } ?? ""))
        .font(Fonts.medium(16)).foregroundStyle(Palette.ink)
      Text(ask.reason).font(Fonts.body(14)).lineSpacing(4).foregroundStyle(Palette.ink2)
      if !ask.saved.isEmpty {
        VStack(spacing: 6) {
          ForEach(ask.saved) { s in choice(s.label, on: picked == s.id) { picked = s.id } }
          choice(card ? "Another card" : personal ? "Other details" : "Another sign-in", on: typing) { picked = nil }
        }
      }
      if !shown.isEmpty {
        if !typing { Dim("Not saved yet:") }
        ForEach(shown) { f in
          VStack(alignment: .leading, spacing: 4) {
            Text(f.label).font(Fonts.body(13)).foregroundStyle(Palette.ink3)
            Group {
              if f.secure { SecureField(f.placeholder, text: binding(f.key)) } else { TextField(f.placeholder, text: binding(f.key)) }
            }
            .textContentType(f.content)
            .keyboardType(f.keyboard)
            .textInputAutocapitalization(
              ["name", "first_name", "last_name", "town", "county", "country", "address_line1", "address_line2"].contains(f.key)
                ? .words : ["postcode", "vehicle_registration"].contains(f.key) ? .characters : .never)
            .autocorrectionDisabled()
            .font(Fonts.body(16)).foregroundStyle(Palette.ink)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Palette.tint, in: .rect(cornerRadius: 12))
          }
        }
        HStack(spacing: 10) {
          CheckBox(on: save) { save.toggle() }
          Text("\(typing ? "Save for next time" : "Add to the saved details") (in the Mac’s Keychain)").font(Fonts.body(15)).foregroundStyle(Palette.ink2)
        }
      }
      if let error { Dim(error).foregroundStyle(Palette.red) }
      HStack(spacing: 8) {
        Pill(label: card ? "Approve\(ask.amount.map { " \($0)" } ?? "")" : personal ? "Approve" : "Approve sign-in", small: true) { give() }
          .disabled(!ready).opacity(ready ? 1 : 0.5)
        Pill(label: "No", kind: .plain, small: true) { no() }
        Spacer(minLength: 0)
      }
      .disabled(sent).opacity(sent ? 0.5 : 1)
      Text("The agent never sees these. LifeOS types them into \(ask.site) only, for this one \(card ? "payment" : personal ? "form" : "sign-in").")
        .font(Fonts.body(13)).foregroundStyle(Palette.ink3)
    }
    .onAppear {
      if !started { started = true; picked = ask.saved.first?.id }
    }
  }

  private func binding(_ key: String) -> Binding<String> {
    Binding(get: { values[key] ?? "" }, set: { values[key] = $0 })
  }

  private func choice(_ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Circle().strokeBorder(on ? Palette.accent : Palette.ink4, lineWidth: 2)
          .background(Circle().fill(on ? Palette.accent : .clear)).frame(width: 16, height: 16)
        Text(label).font(Fonts.ui(15, .regular)).foregroundStyle(Palette.ink)
        Spacer(minLength: 0)
      }
      .padding(.vertical, 10).padding(.horizontal, 12)
      .background(on ? Palette.select : Palette.tint, in: .rect(cornerRadius: 12))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  private func give() {
    sent = true
    error = nil
    struct Body: Encodable { let savedId: String?; let values: [String: String]?; let save: Bool }
    let typed = Dictionary(uniqueKeysWithValues: shown.map { ($0.key, values[$0.key] ?? "") })
    let body = Body(savedId: picked, values: typed, save: save)
    Task {
      do {
        try await store.net.fire("POST", "/api/approvals/\(approval.id)/secret", json: body)
        store.approvals.removeAll { $0.id == approval.id }
      } catch {
        self.error = error.localizedDescription
        sent = false
      }
    }
  }

  private func no() {
    sent = true
    Task {
      do { try await store.decide(approval, "no") } catch { self.error = error.localizedDescription; sent = false }
    }
  }
}

/// Settings › Cards and sign-ins: what's saved for agents, with View, Edit and Forget. The values stay in the Mac's
/// Keychain; seeing or changing them asks for Face ID first (the server refuses from the Mac itself).
struct SecretsPage: View {
  @Environment(Store.self) private var store
  @State private var list: [SecretSummary]?
  @State private var open: (id: String, edit: Bool)?
  @State private var values: [String: String] = [:]
  @State private var site = ""
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Dim("When an agent needs to pay, sign in or fill in your details, it asks here with the site and amount. You pick one of these or type a new one, and that approves it. LifeOS types it into that site only; the agent never sees it. Virtual cards with a limit are a good fit.")
      if let error { Dim(error).foregroundStyle(Palette.red) }
      if list?.isEmpty == true { Dim("Nothing saved yet.") }
      VStack(spacing: 0) {
        ForEach(list ?? []) { s in
          VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
              VStack(alignment: .leading, spacing: 3) {
                Text(s.label).font(Fonts.body(16)).foregroundStyle(Palette.ink)
                Text(s.kind == "payment_card" ? "Card" : s.kind == "login" ? "Sign-in" : "Personal details")
                  .font(Fonts.body(13)).foregroundStyle(Palette.ink3)
              }
              Spacer(minLength: 0)
              Pill(label: open?.id == s.id && open?.edit == false ? "Hide" : "View", kind: .plain, small: true) {
                if open?.id == s.id && open?.edit == false { close() } else { show(s, edit: false) }
              }
              Pill(label: "Edit", kind: .plain, small: true) { show(s, edit: true) }
              Pill(label: "Forget", kind: .plain, small: true) { forget(s.id) }
            }
            if let o = open, o.id == s.id { detail(s, edit: o.edit) }
          }
          .padding(.vertical, 12)
          .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
        }
      }
    }
    .task { await load() }
    .onDisappear { close() }
  }

  @ViewBuilder private func detail(_ s: SecretSummary, edit: Bool) -> some View {
    let fields = SecretKinds.fields(s.kind)
    if !edit {
      VStack(alignment: .leading, spacing: 6) {
        if let site = s.site { line("Site", site) }
        ForEach(fields.filter { !(values[$0.key] ?? "").isEmpty }) { f in line(f.label, values[f.key] ?? "") }
      }
    } else {
      VStack(alignment: .leading, spacing: 8) {
        if s.kind == "login" { box("Site", text: $site) }
        ForEach(fields) { f in
          box(f.label + (s.kind == "personal_info" ? " (optional)" : ""), text: Binding(
            get: { values[f.key] ?? "" }, set: { values[f.key] = $0 }), secure: f.secure)
        }
        HStack(spacing: 8) {
          Pill(label: "Save", small: true) { save(s) }
          Pill(label: "Cancel", kind: .plain, small: true) { close() }
        }
      }
    }
  }

  private func line(_ label: String, _ value: String) -> some View {
    HStack(alignment: .top, spacing: 10) {
      Text(label).font(Fonts.body(14)).foregroundStyle(Palette.ink3).frame(width: 120, alignment: .leading)
      Text(value).font(Fonts.mono(14)).foregroundStyle(Palette.ink).textSelection(.enabled)
      Spacer(minLength: 0)
    }
  }

  private func box(_ label: String, text: Binding<String>, secure: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(Fonts.body(13)).foregroundStyle(Palette.ink3)
      Field(placeholder: "", text: text, secure: secure)
    }
  }

  private func close() {
    open = nil
    values = [:]
  }

  /// Face ID (or the passcode), then the values from the Mac.
  private func show(_ s: SecretSummary, edit: Bool) {
    error = nil
    Task {
      let ctx = LAContext()
      do {
        guard try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Show \(s.label)") else { return }
      } catch { return }
      struct Got: Decodable { let values: [String: String] }
      do {
        let got: Got = try await store.net.get("/api/secrets/\(s.id)/values")
        values = got.values
        site = s.site ?? ""
        open = (s.id, edit)
      } catch { self.error = error.localizedDescription }
    }
  }

  private func save(_ s: SecretSummary) {
    struct Body: Encodable { let values: [String: String]; let site: String? }
    Task {
      do {
        list = try await store.net.call("PUT", "/api/secrets/\(s.id)", json: Body(values: values, site: s.kind == "login" ? site : nil))
        close()
      } catch { self.error = error.localizedDescription }
    }
  }

  private func load() async {
    do { list = try await store.net.get("/api/secrets") } catch { self.error = error.localizedDescription }
  }

  private func forget(_ id: String) {
    Task {
      do {
        try await store.net.fire("DELETE", "/api/secrets/\(id)")
        if open?.id == id { close() }
        await load()
      } catch { self.error = error.localizedDescription }
    }
  }
}
