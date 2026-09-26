import CElectronNativeBrowser
import Foundation

public enum NativeBrowserNavigationDecisionKind: UInt32, Sendable {
  case beforeUnload = 1
  case repostForm = 2
  case openInApp = 3
}

public enum NativeBrowserNavigationDecisionAnswer: UInt32, Sendable {
  case cancel = 0
  case proceed = 1
  /// Acknowledges a successfully created app window, not merely a user choice
  /// or a metadata update. The bridge does not create that window for the UI.
  case openedInApp = 2
}

public struct NativeBrowserNavigationDecision: Equatable, Sendable {
  public let requestID: UInt64
  public let kind: NativeBrowserNavigationDecisionKind
  public let snapshot: NativeBrowserSnapshot
  public let webContentsID: Int32
  public let document: NativeBrowserToken
  public let isReload: Bool
  public let origin: String
  public let url: String
  public let appID: String
  public let manifestID: String
  public let name: String
  public let scope: String
  public let themeColor: String
  public let backgroundColor: String
}

public struct NativeBrowserNavigationDecisionCompletion: Equatable, Sendable {
  public let requestID: UInt64
  public let status: UInt32
}

enum NativeBrowserDecisionDelivery: Sendable {
  case requested(NativeBrowserDecisionWire)
  case completed(NativeBrowserNavigationDecisionCompletion)
  init(_ event: ElectronNativeBrowserDecisionEventV1, owner: UUID) throws {
    if event.event == UInt32(ELECTRON_NATIVE_DECISION_COMPLETED) {
      guard event.request_id != 0, event.reserved == 0,
            event.status <= UInt32(ELECTRON_NATIVE_BROWSER_LIMIT_EXCEEDED),
            event.status != UInt32(ELECTRON_NATIVE_BROWSER_PENDING) else {
        throw NativeBrowserClientError.invalidABI
      }
      self = .completed(.init(requestID: event.request_id, status: event.status))
    } else {
      self = .requested(try NativeBrowserDecisionWire(event, owner: owner))
    }
  }
}

// Copy bounded borrowed C storage on its owning thread. Decode only immutable,
// owned values off the UI actor; no native handle/context/pointer crosses over.
struct NativeBrowserDecisionWire: Sendable {
  struct Text: Sendable {
    let offset: UInt64
    let length: UInt64
    init(_ value: ElectronNativeBrowserTextV1) { offset = value.offset; length = value.length }
  }
  let id: UInt64
  let kind: NativeBrowserNavigationDecisionKind
  let snapshot: NativeBrowserSnapshot
  let webContentsID: Int32
  let document: NativeBrowserToken
  let isReload: Bool
  let spans: [Text]
  let bytes: Data

  init(_ event: ElectronNativeBrowserDecisionEventV1, owner: UUID) throws {
    guard event.request_id != 0, event.event == UInt32(ELECTRON_NATIVE_DECISION_REQUESTED),
          event.status == UInt32(ELECTRON_NATIVE_BROWSER_PENDING), event.reserved == 0,
          event.state.reserved == 0, event.state.model_revision > 0, event.state.layout_revision > 0,
          event.state.window_session_id > 0, event.web_contents_id > 0,
          let kind = NativeBrowserNavigationDecisionKind(rawValue: event.kind),
          event.flags & ~UInt32(ELECTRON_NATIVE_DECISION_IS_RELOAD) == 0,
          event.utf8_length <= UInt64(ELECTRON_NATIVE_BROWSER_MAX_DECISION_TEXT_BYTES),
          event.utf8_length == 0 || event.utf8 != nil else {
      throw NativeBrowserClientError.invalidABI
    }
    id = event.request_id
    self.kind = kind
    snapshot = NativeBrowserSnapshot(event.state, owner: owner)
    webContentsID = event.web_contents_id
    document = NativeBrowserToken(event.document)
    isReload = event.flags & UInt32(ELECTRON_NATIVE_DECISION_IS_RELOAD) != 0
    spans = [event.origin, event.url, event.app_id, event.manifest_id, event.name,
             event.scope, event.theme_color, event.background_color].map(Text.init)
    bytes = event.utf8_length == 0 ? Data() : Data(bytes: event.utf8!, count: Int(event.utf8_length))
  }

  func decode() throws -> NativeBrowserNavigationDecision {
    try Task.checkCancellation()
    let texts = try spans.map { span in
      let count = UInt64(bytes.count)
      guard span.offset <= count, span.length <= count - span.offset,
            let value = String(data: bytes.subdata(in: Int(span.offset)..<Int(span.offset + span.length)),
                               encoding: .utf8) else { throw NativeBrowserClientError.invalidABI }
      return value
    }
    return NativeBrowserNavigationDecision(requestID: id, kind: kind, snapshot: snapshot,
      webContentsID: webContentsID, document: document, isReload: isReload,
      origin: texts[0], url: texts[1], appID: texts[2], manifestID: texts[3],
      name: texts[4], scope: texts[5], themeColor: texts[6], backgroundColor: texts[7])
  }
}

@MainActor
final class NativeBrowserDecisionSession {
  typealias Handler = @MainActor (NativeBrowserNavigationDecision) async throws -> NativeBrowserNavigationDecisionAnswer
  typealias Failure = @MainActor (UInt64, any Error) -> Void
  private final class Pending { var task: Task<Void, Never>? }
  private let handler: Handler
  private let failure: Failure
  private let completion: @MainActor (NativeBrowserNavigationDecisionCompletion) -> Void
  private let reply: @MainActor (UInt64, UInt32) -> UInt32
  private var pending: [UInt64: Pending] = [:]
  private var active = true

  init(handler: @escaping Handler, failure: @escaping Failure,
       completion: @escaping @MainActor (NativeBrowserNavigationDecisionCompletion) -> Void,
       reply: @escaping @MainActor (UInt64, UInt32) -> UInt32) {
    self.handler = handler
    self.failure = failure
    self.completion = completion
    self.reply = reply
  }

  func invalidate() {
    active = false
    for value in pending.values { value.task?.cancel() }
    pending.removeAll()
  }

  func receive(_ wire: NativeBrowserDecisionWire) {
    guard active else { return }
    guard pending[wire.id] == nil, pending.count < Int(ELECTRON_NATIVE_BROWSER_MAX_PENDING_DECISIONS) else {
      invalid(wire.id, error: NativeBrowserClientError.invalidABI)
      return
    }
    let value = Pending()
    pending[wire.id] = value
    let worker = Task.detached { try wire.decode() }
    value.task = Task { @MainActor [weak self, handler] in
      do {
        let prompt = try await withTaskCancellationHandler {
          try await worker.value
        } onCancel: { worker.cancel() }
        try Task.checkCancellation()
        let answer = try await handler(prompt)
        try Task.checkCancellation()
        guard let self, self.active, self.pending[wire.id] === value else { return }
        guard answer != .openedInApp || prompt.kind == .openInApp else {
          throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
        }
        self.send(wire.id, answer: answer)
      } catch {
        guard !Task.isCancelled, let self, self.active, self.pending[wire.id] === value else { return }
        self.failure(wire.id, error)
        // Failure is explicit and fail-closed. Never accept beforeunload or
        // invent successful PWA launch because a UI handler failed.
        self.send(wire.id, answer: .cancel)
      }
    }
  }

  func invalid(_ id: UInt64, error: any Error) {
    guard active else { return }
    pending.removeValue(forKey: id)?.task?.cancel()
    failure(id, error)
    if active && id != 0 { reportReplyStatus(id, reply(id, UInt32(ELECTRON_NATIVE_DECISION_CANCEL))) }
  }

  func complete(_ value: NativeBrowserNavigationDecisionCompletion) {
    guard active else { return }
    pending.removeValue(forKey: value.requestID)?.task?.cancel()
    completion(value)
  }

  private func send(_ id: UInt64, answer: NativeBrowserNavigationDecisionAnswer) {
    guard active, pending[id] != nil else { return }
    reportReplyStatus(id, reply(id, answer.rawValue))
    // Keep the UI operation registered until native completion. A task result
    // or a queued reply is not an engine completion receipt.
  }

  private func reportReplyStatus(_ id: UInt64, _ status: UInt32) {
    if active && status != UInt32(ELECTRON_NATIVE_BROWSER_OK) &&
        status != UInt32(ELECTRON_NATIVE_BROWSER_PENDING) {
      failure(id, NativeBrowserFailure(status))
    }
  }
}
