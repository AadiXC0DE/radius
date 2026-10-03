import AppKit
import Foundation

enum RadiusNativeProfileMenuAction: String, Codable, Equatable, Sendable {
  case selectProfile = "select-profile"
  case openPrivateWindow = "open-private-window"
  case editProfiles = "edit-profiles"
  case createSpace = "create-space"
  case dismiss
}

struct RadiusNativeProfileMenuResponse: Codable, Equatable, Sendable {
  let action: RadiusNativeProfileMenuAction
  let profileId: String?

  static let dismissed = RadiusNativeProfileMenuResponse(action: .dismiss, profileId: nil)
}

struct RadiusNativeProfileMenuProfile: Decodable, Equatable, Sendable {
  let id: String
  let name: String
  let isActive: Bool
  let colorHex: String?

  private enum CodingKeys: String, CodingKey {
    case id
    case name
    case isActive
    case colorHex
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    id = String(
      (try values.decodeIfPresent(String.self, forKey: .id) ?? "").prefix(256)
    )
    let decodedName = String(
      (try values.decodeIfPresent(String.self, forKey: .name) ?? "Profile").prefix(160)
    )
    let trimmedName = decodedName.trimmingCharacters(in: .whitespacesAndNewlines)
    name = trimmedName.isEmpty ? "Profile" : trimmedName
    isActive = try values.decodeIfPresent(Bool.self, forKey: .isActive) ?? false
    let decodedColor = try values.decodeIfPresent(String.self, forKey: .colorHex)
    colorHex = decodedColor.map { String($0.prefix(32)) }
  }
}

struct RadiusNativeProfileMenuRequest: Decodable, Equatable, Sendable {
  let profiles: [RadiusNativeProfileMenuProfile]

  private enum CodingKeys: String, CodingKey {
    case profiles
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let decoded = try values.decodeIfPresent(
      [RadiusNativeProfileMenuProfile].self,
      forKey: .profiles
    ) ?? []
    var seen = Set<String>()
    profiles = decoded.prefix(100).filter { profile in
      !profile.id.isEmpty && seen.insert(profile.id).inserted
    }
  }
}

enum RadiusNativeProfileMenuPresentation {
  static let minimumWidth: CGFloat = 192
  static let anchorGap: CGFloat = 4

  static func shortcut(forProfileIndex index: Int) -> String {
    guard index >= 0, index < 9 else { return "" }
    return String(index + 1)
  }

  static func anchorPoint(sourceView: NSView) -> CGPoint {
    CGPoint(
      x: sourceView.bounds.minX,
      y: sourceView.isFlipped
        ? sourceView.bounds.maxY + anchorGap
        : sourceView.bounds.minY - anchorGap
    )
  }
}

@MainActor
private final class RadiusNativeProfileMenuItemPayload: NSObject {
  let response: RadiusNativeProfileMenuResponse

  init(_ response: RadiusNativeProfileMenuResponse) {
    self.response = response
  }
}

@MainActor
final class RadiusNativeProfileMenuSession: NSObject {
  private let request: RadiusNativeProfileMenuRequest
  private let sourceView: NSView
  private var menu: NSMenu?
  private var selectedResponse: RadiusNativeProfileMenuResponse?

  init(request: RadiusNativeProfileMenuRequest, sourceView: NSView) {
    self.request = request
    self.sourceView = sourceView
  }

  func present() -> RadiusNativeProfileMenuResponse? {
    guard sourceView.window != nil, !sourceView.bounds.isEmpty else { return nil }
    let menu = buildMenu()
    self.menu = menu
    menu.popUp(
      positioning: nil,
      at: RadiusNativeProfileMenuPresentation.anchorPoint(sourceView: sourceView),
      in: sourceView
    )
    self.menu = nil
    return selectedResponse ?? .dismissed
  }

  @objc private func activateItem(_ sender: NSMenuItem) {
    guard sender.isEnabled,
      let payload = sender.representedObject as? RadiusNativeProfileMenuItemPayload
    else { return }
    selectedResponse = payload.response
    menu?.cancelTrackingWithoutAnimation()
  }

  private func buildMenu() -> NSMenu {
    let menu = NSMenu(title: "Spaces")
    menu.autoenablesItems = false
    menu.minimumWidth = RadiusNativeProfileMenuPresentation.minimumWidth
    menu.allowsContextMenuPlugIns = false
    menu.appearance = sourceView.effectiveAppearance
    if #available(macOS 14.0, *) { menu.presentationStyle = .regular }

    let header = NSMenuItem(title: "Spaces", action: nil, keyEquivalent: "")
    header.isEnabled = false
    header.attributedTitle = NSAttributedString(
      string: "Spaces",
      attributes: [
        .font: NSFont.systemFont(ofSize: 11, weight: .medium),
        .foregroundColor: NSColor.secondaryLabelColor,
      ]
    )
    header.identifier = NSUserInterfaceItemIdentifier("radius.profile-menu.header")
    menu.addItem(header)

    for (index, profile) in request.profiles.enumerated() {
      let shortcut = RadiusNativeProfileMenuPresentation.shortcut(forProfileIndex: index)
      let item = NSMenuItem(
        title: profile.name,
        action: #selector(activateItem(_:)),
        keyEquivalent: shortcut
      )
      item.target = self
      item.keyEquivalentModifierMask = shortcut.isEmpty ? [] : .control
      item.state = profile.isActive ? .on : .off
      item.image = profileDotImage(colorHex: profile.colorHex)
      item.identifier = NSUserInterfaceItemIdentifier(
        "radius.profile-menu.profile.\(profile.id)"
      )
      item.representedObject = RadiusNativeProfileMenuItemPayload(
        .init(action: .selectProfile, profileId: profile.id)
      )
      menu.addItem(item)
    }

    menu.addItem(.separator())
    menu.addItem(
      actionItem(
        title: "Incognito",
        symbolName: "eyeglasses",
        accessibilityIdentifier: "radius.profile-menu.incognito",
        response: .init(action: .openPrivateWindow, profileId: nil)
      )
    )
    menu.addItem(.separator())
    menu.addItem(
      actionItem(
        title: "Manage Spaces…",
        symbolName: "gearshape",
        accessibilityIdentifier: "radius.profile-menu.edit-profiles",
        response: .init(action: .editProfiles, profileId: nil)
      )
    )
    menu.addItem(actionItem(title: "Add Space", symbolName: "plus",
      accessibilityIdentifier: "radius.profile-menu.create-space",
      response: .init(action: .createSpace, profileId: nil)))
    return menu
  }

  private func actionItem(
    title: String,
    symbolName: String,
    accessibilityIdentifier: String,
    response: RadiusNativeProfileMenuResponse
  ) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: #selector(activateItem(_:)), keyEquivalent: "")
    item.target = self
    item.image = NSImage(systemSymbolName: symbolName, accessibilityDescription: title)
    item.identifier = NSUserInterfaceItemIdentifier(accessibilityIdentifier)
    item.representedObject = RadiusNativeProfileMenuItemPayload(response)
    return item
  }

  private func profileDotImage(colorHex: String?) -> NSImage {
    let color = NSColor.radiusHex(colorHex ?? "", fallback: .controlAccentColor)
    let image = NSImage(size: CGSize(width: 12, height: 12), flipped: false) { rect in
      color.setFill()
      NSBezierPath(ovalIn: rect).fill()
      return true
    }
    image.isTemplate = false
    return image
  }
}
