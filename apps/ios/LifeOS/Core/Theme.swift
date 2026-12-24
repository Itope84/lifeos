import SwiftUI
import UIKit

/// LifeOS colours (apps/app/src/lib/theme.ts). The default: Original in light mode, Signals in dark
/// (firmer borders, a hard offset shadow on the card that matters most). No style switch on the iPhone.
enum Palette {
  static let canvas = dyn(light: 0xfaf9f7, dark: 0x161614)
  static let surface = dyn(light: 0xffffff, dark: 0x1f1f1c)
  static let card = dyn(light: 0xffffff, dark: 0x22221f)
  static let tint = dyn(light: 0xf0ede9, dark: 0x2a2925)
  static let select = dyn(light: 0xebe5df, dark: 0x33312c)
  static let rule = dyn(light: 0xe8e4df, dark: 0x2c2c28)
  static let border = dyn(light: 0xe0dbd5, dark: 0x5e5c56)
  static let ruleStrong = dyn(light: 0xd3cec8, dark: 0x45443f)
  static let side = dyn(light: 0xf3f1ee, dark: 0x1b1b19)
  static let scrim = Color.black.opacity(0.45)
  static let ink = dyn(light: 0x1d1d1b, dark: 0xeceae4)
  static let ink2 = dyn(light: 0x3a3936, dark: 0xcfccc5)
  static let ink3 = dyn(light: 0x6b6a66, dark: 0xa3a19a)
  static let ink4 = dyn(light: 0x8f8d88, dark: 0x8a887f)
  static let accent = dyn(light: 0xc0582f, dark: 0xe07a52)
  static let onAccent = dyn(light: 0xffffff, dark: 0x1a0e08)
  static let link = dyn(light: 0x9a3d1e, dark: 0xe8916c)
  static let hot = dyn(light: 0xf6ede9, dark: 0x33251f)
  static let hotBorder = dyn(light: 0xe6d3ca, dark: 0x7a6c62)
  /// Signals (dark only): the hard shadow under a hot card.
  static let hardShadow = Color(red: 0x0b / 255, green: 0x0b / 255, blue: 0x0a / 255)
  static let green = dyn(light: 0x3f7d5f, dark: 0x8db5a1)
  static let amber = dyn(light: 0xa8701f, dark: 0xe0a75e)
  static let red = dyn(light: 0xb84444, dark: 0xe07070)

  private static func dyn(light: UInt32, dark: UInt32) -> Color {
    Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) })
  }

  private static func rgb(_ hex: UInt32) -> UIColor {
    UIColor(
      red: CGFloat((hex >> 16) & 0xff) / 255,
      green: CGFloat((hex >> 8) & 0xff) / 255,
      blue: CGFloat(hex & 0xff) / 255,
      alpha: 1)
  }
}

extension Font {
  /// Headings: rounded, like the web's Arial Rounded.
  static func heading(_ size: CGFloat) -> Font { .system(size: size, weight: .bold, design: .rounded) }
}
