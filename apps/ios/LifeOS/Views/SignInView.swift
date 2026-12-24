import SwiftUI

/// First run: the one-use code from `pnpm cli invite <person>` on the Mac.
struct SignInView: View {
  @Environment(Session.self) private var session
  @State private var code = ""
  @State private var server = ""
  @State private var busy = false
  @State private var error: String?
  @State private var showServer = false

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      Spacer()
      Image("Mark").resizable().scaledToFit().frame(width: 56, height: 56)
      Text("Sign in to LifeOS").font(.heading(28)).foregroundStyle(Palette.ink)
      Text("On a phone that's already set up, open Settings, then Add a device, and scan its QR code with the Camera. Or enter a code from the Mac.")
        .foregroundStyle(Palette.ink3)
      if session.enrolling {
        HStack(spacing: 10) { ProgressView(); Text("Setting up this phone…").foregroundStyle(Palette.ink2) }
      }
      if let e = session.enrolError { Text(e).foregroundStyle(Palette.red).font(.callout) }
      TextField("Code", text: $code)
        .textContentType(.oneTimeCode)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .font(.system(.title3, design: .monospaced))
        .padding(14)
        .background(Palette.surface, in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.border))
        .submitLabel(.go)
        .onSubmit(go)
      if showServer {
        TextField("Server", text: $server)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .padding(14)
          .background(Palette.surface, in: .rect(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.border))
      } else {
        Button("Change server") { showServer = true }
          .font(.footnote)
          .foregroundStyle(Palette.ink3)
      }
      if let error {
        Text(error).foregroundStyle(Palette.red).font(.callout)
      }
      Button(action: go) {
        HStack {
          if busy { ProgressView().tint(Palette.onAccent) }
          Text("Sign in").fontWeight(.semibold)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
      }
      .buttonStyle(.borderedProminent)
      .disabled(code.trimmingCharacters(in: .whitespaces).isEmpty || busy)
      Spacer()
      Spacer()
    }
    .padding(24)
    .background(Palette.canvas)
    .onAppear {
      server = session.server
      #if DEBUG
        // Simulator checks: `SIMCTL_CHILD_LIFEOS_CODE=<code> xcrun simctl launch …` signs in without typing;
        // SIMCTL_CHILD_LIFEOS_SERVER points it at a test server instead.
        if let s = ProcessInfo.processInfo.environment["LIFEOS_SERVER"], !s.isEmpty { server = s }
        if let c = ProcessInfo.processInfo.environment["LIFEOS_CODE"], !c.isEmpty {
          code = c
          go()
        }
      #endif
    }
  }

  private func go() {
    guard !busy else { return }
    busy = true
    error = nil
    Task {
      do {
        try await session.signIn(code: code, server: server)
      } catch {
        #if DEBUG
          print("Sign-in failed: \(error)")
        #endif
        self.error = error.localizedDescription
      }
      busy = false
    }
  }
}
