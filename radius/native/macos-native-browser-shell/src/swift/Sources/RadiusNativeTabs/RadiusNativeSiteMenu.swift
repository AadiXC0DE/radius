import AppKit
import Foundation

public enum RadiusNativePageSiteControlCommand: String, Sendable {
  case refresh
  case toggleAds = "toggle-ads"
  case toggleAutoPip = "toggle-auto-pip"
  case toggleDeveloperMode = "toggle-developer-mode"
}

struct RadiusNativeSiteControlsState: Decodable, Equatable, Sendable {
  let adsBlocked: Bool?
  let autoPip: Bool?
  let developerMode: Bool?
}

enum RadiusNativeSiteMenuAction: String, Codable, CaseIterable, Sendable {
  case share
  case copyLink = "copy-link"
  case toggleAds = "toggle-ads"
  case toggleAutoPip = "toggle-auto-pip"
  case clearCache = "clear-cache"
  case clearCookies = "clear-cookies"
  case openAdvancedSettings = "open-advanced-settings"
  case openThreatProtectionSettings = "open-threat-protection-settings"
  case pruneExpiredThreatRules = "prune-expired-threat-rules"
  case showCertificate = "show-certificate"
}

struct RadiusNativeSiteMenuThreatProtection: Decodable, Equatable, Sendable {
  let enabled: Bool
  let threatRuleCount: Int
  let allowRuleCount: Int
  let lookalikeTargetCount: Int
  let visitedLookalikeTargetCount: Int
}

struct RadiusNativeSiteMenuRequest: Decodable, Equatable, Sendable {
  let pageActions: Bool
  let pageActionsSessionId: String?
  let siteControls: RadiusNativeSiteControlsState?
  let sourceTabId: Int?
  let sourceCellId: String?
  let url: String
  let host: String
  let secure: Bool
  let adsBlocked: Bool
  let autoPip: Bool
  let threatProtection: RadiusNativeSiteMenuThreatProtection?

  private enum CodingKeys: String, CodingKey {
    case presentation
    case pageActionsSessionId, siteControls
    case sourceTabId
    case sourceCellId
    case url
    case host
    case secure
    case adsBlocked
    case autoPip
    case threatProtection
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    pageActions = try values.decodeIfPresent(String.self, forKey: .presentation) == "page-actions"
    pageActionsSessionId = try values.decodeIfPresent(String.self, forKey: .pageActionsSessionId)
    siteControls = try values.decodeIfPresent(RadiusNativeSiteControlsState.self, forKey: .siteControls)
    let decodedSourceTabId = try values.decodeIfPresent(Int.self, forKey: .sourceTabId)
    sourceTabId = decodedSourceTabId.map { $0 > 0 ? $0 : nil } ?? nil
    let decodedSourceCellId = String(
      (try values.decodeIfPresent(String.self, forKey: .sourceCellId) ?? "").prefix(256)
    )
    sourceCellId = decodedSourceCellId.isEmpty ? nil : decodedSourceCellId
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(8_000))
    host = String((try values.decodeIfPresent(String.self, forKey: .host) ?? "").prefix(1_000))
    secure = try values.decodeIfPresent(Bool.self, forKey: .secure) ?? false
    adsBlocked = try values.decodeIfPresent(Bool.self, forKey: .adsBlocked) ?? false
    autoPip = try values.decodeIfPresent(Bool.self, forKey: .autoPip) ?? false
    threatProtection = try values.decodeIfPresent(
      RadiusNativeSiteMenuThreatProtection.self,
      forKey: .threatProtection
    )
  }
}

struct RadiusNativeSiteMenuResponse: Codable, Equatable, Sendable {
  let action: RadiusNativeSiteMenuAction?

  private enum CodingKeys: String, CodingKey {
    case action
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    if let action {
      try container.encode(action, forKey: .action)
    } else {
      try container.encodeNil(forKey: .action)
    }
  }
}

enum RadiusNativeSiteMenuPresentation {
  static let minimumWidth: CGFloat = 160
  static let anchorGap: CGFloat = 4

  static func threatDetail(_ summary: RadiusNativeSiteMenuThreatProtection) -> String {
    let lookalikes = summary.lookalikeTargetCount + summary.visitedLookalikeTargetCount
    return "\(summary.threatRuleCount) blocked, \(summary.allowRuleCount) allowed, \(lookalikes) lookalike"
  }

  static func anchorPoint(sourceView: NSView) -> CGPoint {
    CGPoint(
      x: 0,
      y: sourceView.isFlipped
        ? sourceView.bounds.maxY + anchorGap
        : sourceView.bounds.minY - anchorGap
    )
  }
}

@MainActor
final class RadiusNativeSiteMenuSession: NSObject {
  private let request: RadiusNativeSiteMenuRequest
  private weak var sourceView: NSView?
  private var selectedAction: RadiusNativeSiteMenuAction?
  private var shareItems: [Any] = []

  init(request: RadiusNativeSiteMenuRequest, sourceView: NSView) {
    self.request = request
    self.sourceView = sourceView
  }

  func present() -> RadiusNativeSiteMenuResponse? {
    guard let sourceView, sourceView.window != nil else { return nil }
    let menu = buildMenu()
    menu.popUp(
      positioning: nil,
      at: RadiusNativeSiteMenuPresentation.anchorPoint(sourceView: sourceView),
      in: sourceView
    )
    return RadiusNativeSiteMenuResponse(action: selectedAction)
  }

  @objc private func selectAction(_ sender: NSMenuItem) {
    guard let rawValue = sender.representedObject as? String else { return }
    selectedAction = RadiusNativeSiteMenuAction(rawValue: rawValue)
  }

  @objc private func performShare(_ sender: NSMenuItem) {
    guard let service = sender.representedObject as? NSSharingService,
      !shareItems.isEmpty,
      service.canPerform(withItems: shareItems)
    else { return }
    service.perform(withItems: shareItems)
  }

  private func buildMenu() -> NSMenu {
    let menu = NSMenu(title: "Site settings")
    menu.autoenablesItems = false
    menu.minimumWidth = RadiusNativeSiteMenuPresentation.minimumWidth
    menu.allowsContextMenuPlugIns = false

    addShareItem(to: menu)
    addItem(
      to: menu,
      title: "Copy Link",
      symbol: "link",
      action: .copyLink,
      identifier: "radius.site-menu.copy-link"
    )
    menu.addItem(.separator())
    addItem(
      to: menu,
      title: "Block Ads & Trackers",
      symbol: "hand.raised",
      action: .toggleAds,
      checked: request.adsBlocked,
      identifier: "radius.site-menu.toggle-ads"
    )
    addItem(
      to: menu,
      title: "Auto Picture-in-Picture",
      symbol: "pip.enter",
      action: .toggleAutoPip,
      checked: request.autoPip,
      identifier: "radius.site-menu.toggle-auto-pip"
    )
    menu.addItem(.separator())

    let siteSettingsItem = NSMenuItem(title: "Site Settings", action: nil, keyEquivalent: "")
    siteSettingsItem.image = NSImage(
      systemSymbolName: "gearshape.2",
      accessibilityDescription: "Site Settings"
    )
    siteSettingsItem.identifier = .init("radius.site-menu.site-settings")
    siteSettingsItem.submenu = buildSiteSettingsSubmenu()
    siteSettingsItem.isEnabled = true
    menu.addItem(siteSettingsItem)
    menu.addItem(.separator())

    addItem(
      to: menu,
      title: request.secure ? "Connection is secure" : "Connection is not secure",
      symbol: request.secure ? "lock.fill" : "lock.open",
      action: request.secure ? .showCertificate : nil,
      enabled: request.secure,
      identifier: "radius.site-menu.connection"
    )
    return menu
  }

  private func buildSiteSettingsSubmenu() -> NSMenu {
    let menu = NSMenu(title: "Site Settings")
    menu.autoenablesItems = false
    menu.minimumWidth = 140
    addItem(
      to: menu,
      title: "Clear Cache",
      action: .clearCache,
      identifier: "radius.site-menu.clear-cache"
    )
    addItem(
      to: menu,
      title: "Clear Cookies",
      action: .clearCookies,
      identifier: "radius.site-menu.clear-cookies"
    )

    if let threatProtection = request.threatProtection {
      menu.addItem(.separator())
      addItem(
        to: menu,
        title: threatProtection.enabled ? "Threat Protection On" : "Threat Protection Off",
        symbol: threatProtection.enabled ? "shield.fill" : "shield",
        enabled: false,
        identifier: "radius.site-menu.threat-status"
      )
      addItem(
        to: menu,
        title: RadiusNativeSiteMenuPresentation.threatDetail(threatProtection),
        enabled: false,
        identifier: "radius.site-menu.threat-detail"
      )
      addItem(
        to: menu,
        title: "Threat Protection Settings…",
        action: .openThreatProtectionSettings,
        identifier: "radius.site-menu.threat-settings"
      )
      addItem(
        to: menu,
        title: "Prune Expired Rules",
        action: .pruneExpiredThreatRules,
        identifier: "radius.site-menu.prune-threat-rules"
      )
    }

    menu.addItem(.separator())
    addItem(
      to: menu,
      title: "Advanced Settings…",
      action: .openAdvancedSettings,
      identifier: "radius.site-menu.advanced-settings"
    )
    return menu
  }

  private func addShareItem(to menu: NSMenu) {
    let item = NSMenuItem(title: "Share", action: nil, keyEquivalent: "")
    item.image = NSImage(
      systemSymbolName: "square.and.arrow.up",
      accessibilityDescription: "Share"
    )
    item.identifier = .init("radius.site-menu.share")
    guard let url = URL(string: request.url) else {
      item.isEnabled = false
      menu.addItem(item)
      return
    }
    shareItems = [url]
    let services = NSSharingService.sharingServices(forItems: shareItems)
    guard !services.isEmpty else {
      item.isEnabled = false
      menu.addItem(item)
      return
    }
    let submenu = NSMenu(title: "Share")
    submenu.autoenablesItems = false
    submenu.minimumWidth = RadiusNativeSiteMenuPresentation.minimumWidth
    for service in services {
      let serviceItem = NSMenuItem(
        title: service.title,
        action: #selector(performShare(_:)),
        keyEquivalent: ""
      )
      serviceItem.target = self
      serviceItem.image = service.image
      serviceItem.representedObject = service
      submenu.addItem(serviceItem)
    }
    item.submenu = submenu
    item.isEnabled = true
    menu.addItem(item)
  }

  @discardableResult
  private func addItem(
    to menu: NSMenu,
    title: String,
    symbol: String? = nil,
    action: RadiusNativeSiteMenuAction? = nil,
    checked: Bool = false,
    enabled: Bool = true,
    identifier: String
  ) -> NSMenuItem {
    let item = NSMenuItem(
      title: title,
      action: enabled && action != nil ? #selector(selectAction(_:)) : nil,
      keyEquivalent: ""
    )
    item.target = enabled && action != nil ? self : nil
    item.isEnabled = enabled
    item.state = checked ? .on : .off
    item.representedObject = action?.rawValue
    item.identifier = .init(identifier)
    if let symbol {
      item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: title)
    }
    menu.addItem(item)
    return item
  }
}
