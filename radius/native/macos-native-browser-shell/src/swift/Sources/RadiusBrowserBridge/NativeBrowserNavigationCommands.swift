import CElectronNativeBrowser
import Foundation

public struct NativeBrowserURLNavigation: Equatable, Sendable {
  public var url: String
  public var referrer: String?
  public var extraHeaders: String?
  public init(url: String, referrer: String? = nil, extraHeaders: String? = nil) {
    self.url = url
    self.referrer = referrer
    self.extraHeaders = extraHeaders
  }
}

public enum NativeBrowserNavigationAction: Equatable, Sendable {
  case loadURL(NativeBrowserURLNavigation)
  case back
  case forward
  case historyEntry(Int32)
  case reload(ignoreCache: Bool)
  case stop
}

/// Owned arguments and native guards, not an alternative history controller.
public struct NativeBrowserNavigationRequest: Sendable {
  let owner: UUID
  public let commandID: UInt64
  public let webContentsID: Int32
  public let action: NativeBrowserNavigationAction
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let navigationRevision: UInt64
  let document: NativeBrowserToken?
  let bytes: NavigationCommandBytes

  func withCommand<Result>(_ body: (UnsafePointer<ElectronNativeBrowserNavigateV1>) throws -> Result) rethrows -> Result {
    try bytes.url.withUnsafeBufferPointer { url in
      try bytes.referrer.withUnsafeBufferPointer { referrer in
        try bytes.headers.withUnsafeBufferPointer { headers in
          var command = ElectronNativeBrowserNavigateV1()
          command.command_id = commandID
          command.expected_model_revision = modelRevision
          command.expected_layout_revision = layoutRevision
          command.expected_navigation_revision = navigationRevision
          command.expected_document = .init(high: document?.high ?? 0, low: document?.low ?? 0)
          command.web_contents_id = webContentsID
          command.history_entry_id = -1
          switch action {
          case .loadURL: command.action = UInt32(ELECTRON_NATIVE_NAVIGATE_URL)
          case .back: command.action = UInt32(ELECTRON_NATIVE_NAVIGATE_BACK)
          case .forward: command.action = UInt32(ELECTRON_NATIVE_NAVIGATE_FORWARD)
          case .historyEntry(let id):
            command.action = UInt32(ELECTRON_NATIVE_NAVIGATE_HISTORY_ENTRY)
            command.history_entry_id = id
          case .reload(let ignoreCache):
            command.action = UInt32(ELECTRON_NATIVE_NAVIGATE_RELOAD)
            command.flags = ignoreCache ? UInt32(ELECTRON_NATIVE_NAVIGATE_BYPASS_CACHE) : 0
          case .stop: command.action = UInt32(ELECTRON_NATIVE_NAVIGATE_STOP)
          }
          command.url = url.baseAddress
          command.url_length = UInt64(url.count)
          command.referrer = referrer.baseAddress
          command.referrer_length = UInt64(referrer.count)
          command.extra_headers = headers.baseAddress
          command.extra_headers_length = UInt64(headers.count)
          return try withUnsafePointer(to: &command, body)
        }
      }
    }
  }
}

struct NavigationCommandBytes: Sendable {
  let url: [UInt8]
  let referrer: [UInt8]
  let headers: [UInt8]
  init(action: NativeBrowserNavigationAction, navigation: NativeBrowserNavigation) throws {
    func checked(_ text: String, limit: Int) throws -> [UInt8] {
      guard text.utf8.count <= limit, !text.utf8.contains(0) else {
        throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
      }
      return Array(text.utf8)
    }
    switch action {
    case .loadURL(let options):
      guard !options.url.isEmpty else { throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT)) }
      url = try checked(options.url, limit: Int(ELECTRON_NATIVE_BROWSER_MAX_URL_BYTES))
      referrer = try checked(options.referrer ?? "", limit: Int(ELECTRON_NATIVE_BROWSER_MAX_URL_BYTES))
      headers = try checked(options.extraHeaders ?? "", limit: Int(ELECTRON_NATIVE_BROWSER_MAX_NAVIGATION_HEADERS_BYTES))
    case .historyEntry(let id):
      guard id >= 0, navigation.entries.contains(where: { $0.id == id }) else {
        throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
      }
      url = []; referrer = []; headers = []
    default:
      url = []; referrer = []; headers = []
    }
  }
}

public enum NativeBrowserNavigationDisposition: UInt32, Sendable {
  case notDispatched = 0
  case dispatched = 1
  case openedInApp = 2
  case noTarget = 3
}

/// This is an exactly-once dispatch receipt, NOT a page-load success, navigation
/// commit, or visible-frame measurement. Engine observations own those facts.
public struct NativeBrowserNavigationDispatch: Equatable, Sendable {
  public let status: UInt32
  public let disposition: NativeBrowserNavigationDisposition
  public let replayed: Bool
  public let snapshot: NativeBrowserSnapshot?
  public let navigationRevision: UInt64?
  public var wasDispatched: Bool { disposition == .dispatched }
}

extension NativeBrowserNavigationDispatch {
  init(_ value: ElectronNativeBrowserNavigationCommandResultV1, owner: UUID) throws {
    let command = value.command
    guard command.status <= UInt32(ELECTRON_NATIVE_BROWSER_LIMIT_EXCEEDED),
          command.status != UInt32(ELECTRON_NATIVE_BROWSER_PENDING),
          command.replayed <= 1, command.reserved == 0, command.state.reserved == 0,
          value.reserved == 0, let disposition = NativeBrowserNavigationDisposition(rawValue: value.disposition),
          command.changed == (disposition == .dispatched ? 1 : 0),
          command.status != UInt32(ELECTRON_NATIVE_BROWSER_OK) || disposition != .notDispatched else {
      throw NativeBrowserClientError.invalidABI
    }
    let hasState = command.state.window_session_id > 0 &&
      command.state.model_revision > 0 && command.state.layout_revision > 0
    guard command.status != UInt32(ELECTRON_NATIVE_BROWSER_OK) || hasState else {
      throw NativeBrowserClientError.invalidABI
    }
    status = command.status
    self.disposition = disposition
    replayed = command.replayed != 0
    snapshot = hasState ? NativeBrowserSnapshot(command.state, owner: owner) : nil
    navigationRevision = value.navigation_revision == 0 ? nil : value.navigation_revision
  }
}

@MainActor final class PendingNativeBrowserNavigation {
  let request: NativeBrowserNavigationRequest
  let continuation: CheckedContinuation<NativeBrowserNavigationDispatch, any Error>
  init(request: NativeBrowserNavigationRequest,
       continuation: CheckedContinuation<NativeBrowserNavigationDispatch, any Error>) {
    self.request = request
    self.continuation = continuation
  }
}
