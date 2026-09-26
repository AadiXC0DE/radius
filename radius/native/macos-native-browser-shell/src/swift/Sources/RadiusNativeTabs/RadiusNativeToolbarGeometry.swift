import CoreGraphics

public struct RadiusNativeToolbarGeometryLayout: Equatable, Sendable {
  public let omniboxSurfaceFrame: CGRect?
  public let omniboxActivationFrame: CGRect?
  public let splitControlFrame: CGRect?
  public let pwaControlFrame: CGRect?
  public let bookmarkControlFrame: CGRect?
  public let siteControlFrame: CGRect?
  public let extensionToolbarFrame: CGRect?
  public let terminalControlFrame: CGRect?
  public let diffControlFrame: CGRect?
  public let chatControlFrame: CGRect?
  public let closeSplitControlFrame: CGRect?
}

public struct RadiusNativeToolbarTrailingOccupancy: Equatable, Sendable {
  public let extensionActionCount: Int
  public let terminalActionVisible: Bool
  public let diffActionVisible: Bool
  public let chatActionOccupied: Bool
  public let closeSplitVisible: Bool

  public init(
    extensionActionCount: Int = 0,
    terminalActionVisible: Bool = false,
    diffActionVisible: Bool = false,
    chatActionOccupied: Bool = false,
    closeSplitVisible: Bool = false
  ) {
    self.extensionActionCount = max(0, extensionActionCount)
    self.terminalActionVisible = terminalActionVisible
    self.diffActionVisible = diffActionVisible
    self.chatActionOccupied = chatActionOccupied
    self.closeSplitVisible = closeSplitVisible
  }
}

/// Resolves native toolbar frames from the AppKit-owned address-bar lane and a
/// semantic inventory of the still-renderer-owned trailing controls. No DOM
/// coordinates cross the native-shell boundary.
public enum RadiusNativeToolbarGeometryEngine {
  public static let leadingControlGap: CGFloat = 6
  public static let trailingClusterGap: CGFloat = 6
  public static let trailingControlGap: CGFloat = 6
  public static let extensionControlGap: CGFloat = 4
  public static let trailingControlSize: CGFloat = 28
  // The renderer's 68pt minimum expands to 69pt with the current native-font
  // label metrics. Treat the resolved control width as a geometry axiom so the
  // AppKit activation surface ends on the same physical pixel.
  public static let chatControlWidth: CGFloat = 69
  public static let addressActionInset: CGFloat = 6
  public static let addressActionGap: CGFloat = 2
  public static let addressActionSize: CGFloat = 24
  public static let splitControlSize: CGFloat = 24

  public static func layout(
    addressBarFrame: CGRect?,
    presentation: RadiusNativeSinglePaneLayout,
    includesSidebarToggle: Bool = true,
    closeSplitVisible: Bool = false,
    trailingOccupancy: RadiusNativeToolbarTrailingOccupancy? = nil
  ) -> RadiusNativeToolbarGeometryLayout {
    guard let addressBarFrame, !addressBarFrame.isEmpty else {
      return RadiusNativeToolbarGeometryLayout(
        omniboxSurfaceFrame: nil,
        omniboxActivationFrame: nil,
        splitControlFrame: nil,
        pwaControlFrame: nil,
        bookmarkControlFrame: nil,
        siteControlFrame: nil,
        extensionToolbarFrame: nil,
        terminalControlFrame: nil,
        diffControlFrame: nil,
        chatControlFrame: nil,
        closeSplitControlFrame: nil
      )
    }

    let occupiedCloseSplitVisible = closeSplitVisible || trailingOccupancy?.closeSplitVisible == true
    let closeSplitControlFrame: CGRect? = closeSplitVisible
      ? CGRect(
        x: addressBarFrame.maxX - trailingControlSize,
        y: addressBarFrame.midY - (trailingControlSize / 2),
        width: trailingControlSize,
        height: trailingControlSize
      )
      : nil
    let toolbarContentMaxX = max(
      addressBarFrame.minX,
      addressBarFrame.maxX - (occupiedCloseSplitVisible ? trailingControlSize + trailingControlGap : 0)
    )
    let navigationFrame = RadiusNativeNavigationChromeGeometry.frame(
      addressBarFrame: addressBarFrame,
      includesSidebarToggle: includesSidebarToggle
    )
    let omniboxMinX = min(
      toolbarContentMaxX,
      navigationFrame.maxX + leadingControlGap
    )
    let extensionActionCount = presentation.extensionToolbarVisible
      ? presentation.extensionActions.count
      : 0
    let occupiedExtensionActionCount = max(
      extensionActionCount,
      trailingOccupancy?.extensionActionCount ?? 0
    )
    let extensionToolbarWidth = extensionActionCount > 0
      ? (CGFloat(extensionActionCount) * trailingControlSize)
        + (CGFloat(extensionActionCount - 1) * extensionControlGap)
      : 0
    let occupiedExtensionToolbarWidth = occupiedExtensionActionCount > 0
      ? (CGFloat(occupiedExtensionActionCount) * trailingControlSize)
        + (CGFloat(occupiedExtensionActionCount - 1) * extensionControlGap)
      : 0
    let occupiedTerminalActionVisible = presentation.terminalActionVisible
      || trailingOccupancy?.terminalActionVisible == true
    let occupiedDiffActionVisible = presentation.diffActionVisible
      || trailingOccupancy?.diffActionVisible == true
    let occupiedChatAction = presentation.chatActionVisible
      || trailingOccupancy?.chatActionOccupied == true
    let trailingItemCount =
      (occupiedExtensionActionCount > 0 ? 1 : 0)
      + (occupiedTerminalActionVisible ? 1 : 0)
      + (occupiedDiffActionVisible ? 1 : 0)
      + (occupiedChatAction ? 1 : 0)
    let trailingToolbarWidth =
      occupiedExtensionToolbarWidth
      + (occupiedTerminalActionVisible ? trailingControlSize : 0)
      + (occupiedDiffActionVisible ? trailingControlSize : 0)
      + (occupiedChatAction ? chatControlWidth : 0)
      + (CGFloat(max(0, trailingItemCount - 1)) * trailingControlGap)
    let requestedOmniboxMaxX =
      toolbarContentMaxX - trailingClusterGap - trailingToolbarWidth
    let omniboxMaxX = min(
      toolbarContentMaxX,
      max(omniboxMinX, requestedOmniboxMaxX)
    )
    let omniboxSurfaceFrame = CGRect(
      x: omniboxMinX,
      y: addressBarFrame.minY,
      width: omniboxMaxX - omniboxMinX,
      height: addressBarFrame.height
    )
    let omniboxActivationFrame = RadiusNativeOmniboxChromeGeometry.activationFrame(
      from: omniboxSurfaceFrame,
      trailingActionReserve: presentation.pwaInstallActionVisible ? 136 : 112
    )

    let siteControlVisible = presentation.siteMenuVisible || presentation.permissionPromptId != nil
    let siteControlFrame: CGRect? = {
      guard siteControlVisible, omniboxSurfaceFrame.width >= addressActionSize else { return nil }
      let frame = CGRect(
        x: omniboxSurfaceFrame.maxX - addressActionInset - addressActionSize,
        y: addressBarFrame.midY - (addressActionSize / 2),
        width: addressActionSize,
        height: addressActionSize
      )
      return frame.minX >= omniboxSurfaceFrame.minX ? frame : nil
    }()
    let splitControlFrame: CGRect? = {
      guard omniboxSurfaceFrame.width >= splitControlSize else { return nil }
      let postSplitActionCount = siteControlVisible ? 1 : 0
      let centerX = omniboxSurfaceFrame.maxX
        - addressActionInset
        - (CGFloat(postSplitActionCount) * (addressActionSize + addressActionGap))
        - (splitControlSize / 2)
      let minimumX = omniboxSurfaceFrame.minX
      let maximumX = omniboxSurfaceFrame.maxX - splitControlSize
      let centeredX = centerX - (splitControlSize / 2)
      let x = min(maximumX, max(minimumX, centeredX))
      return CGRect(
        x: x,
        y: addressBarFrame.midY - (splitControlSize / 2),
        width: splitControlSize,
        height: splitControlSize
      )
    }()
    let bookmarkControlFrame: CGRect? = {
      guard presentation.bookmarkActionVisible else { return nil }
      let controlsAfterBookmark = 1 + (siteControlVisible ? 1 : 0)
      let x = omniboxSurfaceFrame.maxX
        - addressActionInset
        - addressActionSize
        - (CGFloat(controlsAfterBookmark) * (addressActionSize + addressActionGap))
      let frame = CGRect(
        x: x,
        y: addressBarFrame.midY - (addressActionSize / 2),
        width: addressActionSize,
        height: addressActionSize
      )
      return frame.minX >= omniboxSurfaceFrame.minX ? frame : nil
    }()
    let pwaControlFrame: CGRect? = {
      guard presentation.pwaInstallActionVisible else { return nil }
      let controlsAfterPwa =
        1 + (siteControlVisible ? 1 : 0) + (presentation.bookmarkActionVisible ? 1 : 0)
      let x = omniboxSurfaceFrame.maxX
        - addressActionInset
        - addressActionSize
        - (CGFloat(controlsAfterPwa) * (addressActionSize + addressActionGap))
      let frame = CGRect(
        x: x,
        y: addressBarFrame.midY - (addressActionSize / 2),
        width: addressActionSize,
        height: addressActionSize
      )
      return frame.minX >= omniboxSurfaceFrame.minX ? frame : nil
    }()
    let chatControlFrame: CGRect? = {
      guard presentation.chatActionVisible else { return nil }
      let frame = CGRect(
        x: toolbarContentMaxX - chatControlWidth,
        y: addressBarFrame.midY - (trailingControlSize / 2),
        width: chatControlWidth,
        height: trailingControlSize
      )
      return frame.minX >= omniboxMinX ? frame : nil
    }()
    var trailingCursor = toolbarContentMaxX
    if occupiedChatAction {
      trailingCursor -= chatControlWidth + trailingControlGap
    }
    let diffControlFrame: CGRect? = {
      guard presentation.diffActionVisible else { return nil }
      let frame = CGRect(
        x: trailingCursor - trailingControlSize,
        y: addressBarFrame.midY - (trailingControlSize / 2),
        width: trailingControlSize,
        height: trailingControlSize
      )
      return frame.minX >= omniboxMinX ? frame : nil
    }()
    if occupiedDiffActionVisible {
      trailingCursor -= trailingControlSize + trailingControlGap
    }
    let terminalControlFrame: CGRect? = {
      guard presentation.terminalActionVisible else { return nil }
      let frame = CGRect(
        x: trailingCursor - trailingControlSize,
        y: addressBarFrame.midY - (trailingControlSize / 2),
        width: trailingControlSize,
        height: trailingControlSize
      )
      return frame.minX >= omniboxMinX ? frame : nil
    }()
    if occupiedTerminalActionVisible {
      trailingCursor -= trailingControlSize + trailingControlGap
    }
    let extensionToolbarFrame: CGRect? = {
      guard extensionActionCount > 0 else { return nil }
      let frame = CGRect(
        x: trailingCursor - extensionToolbarWidth,
        y: addressBarFrame.midY - (trailingControlSize / 2),
        width: extensionToolbarWidth,
        height: trailingControlSize
      )
      return frame.minX >= omniboxMinX ? frame : nil
    }()

    return RadiusNativeToolbarGeometryLayout(
      omniboxSurfaceFrame: omniboxSurfaceFrame,
      omniboxActivationFrame: omniboxActivationFrame,
      splitControlFrame: splitControlFrame,
      pwaControlFrame: pwaControlFrame,
      bookmarkControlFrame: bookmarkControlFrame,
      siteControlFrame: siteControlFrame,
      extensionToolbarFrame: extensionToolbarFrame,
      terminalControlFrame: terminalControlFrame,
      diffControlFrame: diffControlFrame,
      chatControlFrame: chatControlFrame,
      closeSplitControlFrame: closeSplitControlFrame
    )
  }
}
