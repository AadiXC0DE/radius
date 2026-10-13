import CElectronNativeBrowser
import Foundation

public struct NativeBrowserViewportCorners: Equatable, Sendable {
  public let topLeft: UInt32
  public let topRight: UInt32
  public let bottomRight: UInt32
  public let bottomLeft: UInt32
  public static let square = Self(radius: 0)
  public init(topLeft: UInt32, topRight: UInt32, bottomRight: UInt32, bottomLeft: UInt32) {
    self.topLeft = topLeft; self.topRight = topRight
    self.bottomRight = bottomRight; self.bottomLeft = bottomLeft
  }
  public init(radius: UInt32) {
    self.init(topLeft: radius, topRight: radius, bottomRight: radius, bottomLeft: radius)
  }
  var valid: Bool { [topLeft, topRight, bottomRight, bottomLeft].allSatisfy { $0 <= 4096 } }
}

/// Presentation coordinates in the fork's window-content, top-left DIP space.
/// This value never owns a Chromium view or a browser tab's committed state.
public struct NativeBrowserViewport: Equatable, Sendable {
  public let webContentsID: Int32
  public let x: Int32
  public let y: Int32
  public let width: Int32
  public let height: Int32
  public let visible: Bool
  public let corners: NativeBrowserViewportCorners

  public init(webContentsID: Int32, x: Int32, y: Int32,
              width: Int32, height: Int32, visible: Bool = true,
              corners: NativeBrowserViewportCorners = .square) {
    self.webContentsID = webContentsID
    self.x = x
    self.y = y
    self.width = width
    self.height = height
    self.visible = visible
    self.corners = corners
  }

  var valid: Bool {
    webContentsID > 0 && width >= 0 && height >= 0 && corners.valid &&
      (!visible || (width > 0 && height > 0)) &&
      Int64(x) + Int64(width) <= Int64(Int32.max) &&
      Int64(y) + Int64(height) <= Int64(Int32.max)
  }

  var wire: ElectronNativeBrowserViewportV1 {
    .init(web_contents_id: webContentsID, x: x, y: y, width: width, height: height,
          flags: visible ? UInt32(ELECTRON_NATIVE_VIEWPORT_VISIBLE) : 0)
  }

  var wireV2: ElectronNativeBrowserViewportV2 {
    .init(viewport: wire, top_left: corners.topLeft, top_right: corners.topRight,
      bottom_right: corners.bottomRight, bottom_left: corners.bottomLeft)
  }

  init(_ value: ElectronNativeBrowserViewportV2) throws {
    let base = try Self(value.viewport)
    self.init(webContentsID: base.webContentsID, x: base.x, y: base.y,
      width: base.width, height: base.height, visible: base.visible,
      corners: .init(topLeft: value.top_left, topRight: value.top_right,
        bottomRight: value.bottom_right, bottomLeft: value.bottom_left))
    guard valid else { throw NativeBrowserClientError.invalidABI }
  }

  init(_ value: ElectronNativeBrowserViewportV1) throws {
    self.init(webContentsID: value.web_contents_id, x: value.x, y: value.y,
              width: value.width, height: value.height,
              visible: value.flags & UInt32(ELECTRON_NATIVE_VIEWPORT_VISIBLE) != 0)
    guard valid, value.flags & ~UInt32(ELECTRON_NATIVE_VIEWPORT_VISIBLE) == 0 else {
      throw NativeBrowserClientError.invalidABI
    }
  }
}

public struct NativeBrowserViewportSnapshot: Equatable, Sendable {
  let owner: UUID
  public let revision: UInt64
  public let managedCount: UInt32
  public let ownsLease: Bool

  init(_ state: ElectronNativeBrowserViewportStateV1, owner: UUID) throws {
    guard state.revision > 0, state.owned <= 1 else { throw NativeBrowserClientError.invalidABI }
    self.owner = owner
    revision = state.revision
    managedCount = state.count
    ownsLease = state.owned == 1
  }
}

public struct NativeBrowserPresentation: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let viewportRevision: UInt64
  public let viewports: [NativeBrowserViewport]

  func withCommandV2<T>(_ body: (UnsafePointer<ElectronNativeBrowserPresentV2>) throws -> T) rethrows -> T {
    let values = viewports.map(\.wireV2)
    return try values.withUnsafeBufferPointer { buffer in
      var command = ElectronNativeBrowserPresentV2(command_id: commandID,
        expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
        expected_viewport_revision: viewportRevision, viewports: buffer.baseAddress,
        count: UInt64(buffer.count))
      return try withUnsafePointer(to: &command, body)
    }
  }

  func withCommand<T>(_ body: (UnsafePointer<ElectronNativeBrowserPresentV1>) throws -> T) rethrows -> T {
    let values = viewports.map(\.wire)
    return try values.withUnsafeBufferPointer { buffer in
      var command = ElectronNativeBrowserPresentV1(command_id: commandID,
        expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
        expected_viewport_revision: viewportRevision, viewports: buffer.baseAddress,
        count: UInt64(buffer.count))
      return try withUnsafePointer(to: &command, body)
    }
  }
}

public struct NativeBrowserViewportFocus: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let viewportRevision: UInt64
  public let webContentsID: Int32
  var wire: ElectronNativeBrowserFocusV1 {
    .init(command_id: commandID, expected_model_revision: modelRevision,
      expected_layout_revision: layoutRevision, expected_viewport_revision: viewportRevision,
      web_contents_id: webContentsID, reserved: 0)
  }
}

public struct NativeBrowserViewportOutcome: Sendable {
  public let command: NativeBrowserCommandOutcome
  // Replays contain the original presentation receipt, not the current state.
  public let viewport: NativeBrowserViewportSnapshot?
  public var succeeded: Bool { command.succeeded }
}

/// Releases page input ownership without changing selection or presentation.
/// Execute before making a Swift chrome control the first responder; refocusing
/// the page is a separate, explicitly prepared command.
public struct NativeBrowserViewportBlur: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let viewportRevision: UInt64
  public let webContentsID: Int32
  var wire: ElectronNativeBrowserBlurV1 {
    .init(command_id: commandID, expected_model_revision: modelRevision,
      expected_layout_revision: layoutRevision, expected_viewport_revision: viewportRevision,
      web_contents_id: webContentsID, reserved: 0)
  }
}

extension NativeBrowserClient {
  /// Idempotent, exclusive geometry ownership until this client is closed.
  /// A nonempty legacy viewport set or another client's lease returns BUSY;
  /// the application must explicitly retire its migration adapter first.
  public func acquireViewportOwnership() throws -> NativeBrowserViewportSnapshot {
    try withViewportAPI { api, host in
      var state = ElectronNativeBrowserViewportStateV1()
      let status = api.acquire_viewports!(host, &state)
      guard status == UInt32(ELECTRON_NATIVE_BROWSER_OK) else { throw NativeBrowserFailure(status) }
      let snapshot = try NativeBrowserViewportSnapshot(state, owner: viewportClientIdentity)
      guard snapshot.ownsLease else { throw NativeBrowserClientError.invalidABI }
      return snapshot
    }
  }

  public func readViewportSnapshot() throws -> NativeBrowserViewportSnapshot {
    try withViewportAPI { api, host in
      var state = ElectronNativeBrowserViewportStateV1()
      let status = api.read_viewport_state!(host, &state)
      guard status == UInt32(ELECTRON_NATIVE_BROWSER_OK) else { throw NativeBrowserFailure(status) }
      return try NativeBrowserViewportSnapshot(state, owner: viewportClientIdentity)
    }
  }

  public func readViewport(for webContentsID: Int32) throws -> NativeBrowserViewport {
    guard webContentsID > 0 else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT)) }
    return try withViewportAPI { api, host in
      if api.capabilities & UInt64(ELECTRON_NATIVE_BROWSER_CAP_VIEWPORT_CORNERS) != 0 {
        guard let read = api.read_viewport_v2 else { throw NativeBrowserClientError.invalidABI }
        var value = ElectronNativeBrowserViewportV2()
        let status = read(host, webContentsID, &value)
        guard status == UInt32(ELECTRON_NATIVE_BROWSER_OK) else { throw NativeBrowserFailure(status) }
        guard value.viewport.web_contents_id == webContentsID else { throw NativeBrowserClientError.invalidABI }
        return try NativeBrowserViewport(value)
      }
      var value = ElectronNativeBrowserViewportV1()
      let status = api.read_viewport!(host, webContentsID, &value)
      guard status == UInt32(ELECTRON_NATIVE_BROWSER_OK) else { throw NativeBrowserFailure(status) }
      guard value.web_contents_id == webContentsID else { throw NativeBrowserClientError.invalidABI }
      return try NativeBrowserViewport(value)
    }
  }

  public func presentation(_ viewports: [NativeBrowserViewport],
                           expecting snapshot: NativeBrowserSnapshot,
                           viewportState: NativeBrowserViewportSnapshot) throws -> NativeBrowserPresentation {
    guard viewportState.owner == viewportClientIdentity else { throw NativeBrowserClientError.wrongClient }
    guard viewportState.ownsLease else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_BUSY)) }
    guard viewports.count <= Int(ELECTRON_NATIVE_BROWSER_MAX_VIEWPORTS),
          viewports.allSatisfy(\.valid), Set(viewports.map(\.webContentsID)).count == viewports.count else {
      throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
    }
    if viewports.contains(where: { $0.corners != .square }) {
      try withViewportAPI { api, _ in
        guard api.capabilities & UInt64(ELECTRON_NATIVE_BROWSER_CAP_VIEWPORT_CORNERS) != 0,
          api.present_viewports_v2 != nil, api.read_viewport_v2 != nil else {
          throw NativeBrowserClientError.missingCapability
        }
      }
    }
    return NativeBrowserPresentation(owner: viewportClientIdentity,
      commandID: try allocateViewportCommandID(expecting: snapshot, viewportOwner: viewportState.owner),
      modelRevision: snapshot.modelRevision, layoutRevision: snapshot.layoutRevision,
      viewportRevision: viewportState.revision, viewports: viewports)
  }

  /// Focus an already-active, visibly hosted native tab. Selection is a
  /// separate authoritative activation, never inferred by the Swift client.
  public func focusingViewport(_ webContentsID: Int32,
                               expecting snapshot: NativeBrowserSnapshot,
                               viewportState: NativeBrowserViewportSnapshot) throws -> NativeBrowserViewportFocus {
    guard viewportState.owner == viewportClientIdentity else { throw NativeBrowserClientError.wrongClient }
    guard viewportState.ownsLease else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_BUSY)) }
    guard webContentsID > 0 else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT)) }
    return NativeBrowserViewportFocus(owner: viewportClientIdentity,
      commandID: try allocateViewportCommandID(expecting: snapshot, viewportOwner: viewportState.owner),
      modelRevision: snapshot.modelRevision, layoutRevision: snapshot.layoutRevision,
      viewportRevision: viewportState.revision, webContentsID: webContentsID)
  }

  public func blurringViewport(_ webContentsID: Int32,
                               expecting snapshot: NativeBrowserSnapshot,
                               viewportState: NativeBrowserViewportSnapshot) throws -> NativeBrowserViewportBlur {
    guard viewportState.owner == viewportClientIdentity else { throw NativeBrowserClientError.wrongClient }
    guard viewportState.ownsLease else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_BUSY)) }
    guard webContentsID > 0 else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT)) }
    try withViewportBlurAPI { _, _ in }
    return NativeBrowserViewportBlur(owner: viewportClientIdentity,
      commandID: try allocateViewportCommandID(expecting: snapshot, viewportOwner: viewportState.owner),
      modelRevision: snapshot.modelRevision, layoutRevision: snapshot.layoutRevision,
      viewportRevision: viewportState.revision, webContentsID: webContentsID)
  }

  public func execute(_ blur: NativeBrowserViewportBlur) throws -> NativeBrowserViewportOutcome {
    guard blur.owner == viewportClientIdentity else { throw NativeBrowserClientError.wrongClient }
    return try withViewportBlurAPI { api, host in
      var command = blur.wire
      var result = ElectronNativeBrowserViewportResultV1()
      let status = api.blur_viewport!(host, &command, &result)
      return try viewportOutcome(status: status, result: result)
    }
  }

  private func withViewportBlurAPI<T>(_ body: (ElectronNativeBrowserAPIv1, OpaquePointer) throws -> T) throws -> T {
    try withViewportAPI { api, host in
      guard api.capabilities & UInt64(ELECTRON_NATIVE_BROWSER_CAP_VIEWPORT_BLUR) != 0,
            api.blur_viewport != nil else { throw NativeBrowserClientError.missingCapability }
      return try body(api, host)
    }
  }

  public func execute(_ presentation: NativeBrowserPresentation) throws -> NativeBrowserViewportOutcome {
    guard presentation.owner == viewportClientIdentity else { throw NativeBrowserClientError.wrongClient }
    return try withViewportAPI { api, host in
      var result = ElectronNativeBrowserViewportResultV1()
      let status: UInt32
      if api.capabilities & UInt64(ELECTRON_NATIVE_BROWSER_CAP_VIEWPORT_CORNERS) != 0 {
        guard let present = api.present_viewports_v2 else { throw NativeBrowserClientError.invalidABI }
        status = presentation.withCommandV2 { present(host, $0, &result) }
      } else {
        guard presentation.viewports.allSatisfy({ $0.corners == .square }) else {
          throw NativeBrowserClientError.missingCapability
        }
        status = presentation.withCommand { api.present_viewports!(host, $0, &result) }
      }
      return try viewportOutcome(status: status, result: result)
    }
  }

  public func execute(_ focus: NativeBrowserViewportFocus) throws -> NativeBrowserViewportOutcome {
    guard focus.owner == viewportClientIdentity else { throw NativeBrowserClientError.wrongClient }
    return try withViewportAPI { api, host in
      var command = focus.wire
      var result = ElectronNativeBrowserViewportResultV1()
      let status = api.focus_viewport!(host, &command, &result)
      return try viewportOutcome(status: status, result: result)
    }
  }

  private func viewportOutcome(status: UInt32, result: ElectronNativeBrowserViewportResultV1) throws -> NativeBrowserViewportOutcome {
    guard status == result.command.status,
          status != UInt32(ELECTRON_NATIVE_BROWSER_OK) ||
            (result.viewport.revision > 0 && result.viewport.owned == 1) else {
      throw NativeBrowserClientError.invalidABI
    }
    return NativeBrowserViewportOutcome(command: viewportCommandOutcome(result.command),
      viewport: result.viewport.revision == 0 ? nil :
        try NativeBrowserViewportSnapshot(result.viewport, owner: viewportClientIdentity))
  }
}
