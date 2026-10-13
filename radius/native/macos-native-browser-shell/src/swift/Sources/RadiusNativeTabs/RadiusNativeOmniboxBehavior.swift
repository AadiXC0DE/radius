import Foundation

public let RadiusNativeOmniboxMaximumVisibleSuggestions = 8

public struct RadiusNativeOmniboxScopeIdentity: Codable, Equatable, Sendable {
  public let keyword: String?
  public let label: String?
  public let placeholder: String?

  public init(keyword: String? = nil, label: String? = nil, placeholder: String? = nil) {
    self.keyword = keyword
    self.label = label
    self.placeholder = placeholder
  }
}

public enum RadiusNativeOmniboxBehavior {
  public static func normalizeExternalText(_ value: String) -> String {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return "" }
    return trimmed.replacingOccurrences(
      of: "[\\r\\n\\t]+",
      with: " ",
      options: .regularExpression
    )
  }

  public static func displayCandidates(for value: String) -> [String] {
    let normalized = normalizeExternalText(value)
    guard !normalized.isEmpty else { return [] }
    var candidates = [normalized]

    let withoutScheme: String
    if let schemeRange = normalized.range(of: "://") {
      withoutScheme = String(normalized[schemeRange.upperBound...])
      appendUnique(withoutScheme, to: &candidates)
    } else {
      withoutScheme = normalized
    }
    if withoutScheme.hasPrefix("www."), withoutScheme.count > 4 {
      appendUnique(String(withoutScheme.dropFirst(4)), to: &candidates)
    }
    return candidates
  }

  public static func inlineCompletionSuffix(
    fullValue: String,
    typedValue: String
  ) -> String {
    guard !typedValue.isEmpty else { return "" }
    for candidate in displayCandidates(for: fullValue) {
      guard candidate.count > typedValue.count else { continue }
      let prefixEnd = candidate.index(candidate.startIndex, offsetBy: typedValue.count)
      let prefix = String(candidate[..<prefixEnd])
      guard prefix.compare(typedValue, options: .caseInsensitive) == .orderedSame else {
        continue
      }
      return String(candidate[prefixEnd...])
    }
    return ""
  }

  public static func shouldPreserveInlineCompletion(
    defaultMatchChanged: Bool,
    inlineActive: Bool,
    typedDisplay: String?,
    inlineDisplay: String?
  ) -> Bool {
    guard !defaultMatchChanged, inlineActive else { return false }
    guard let typedDisplay, !typedDisplay.isEmpty, let inlineDisplay else { return false }
    guard inlineDisplay.count > typedDisplay.count else { return false }
    return inlineDisplay.hasPrefix(typedDisplay)
  }

  public static func scopeIdentityMatches(
    _ current: RadiusNativeOmniboxScopeIdentity?,
    _ next: RadiusNativeOmniboxScopeIdentity?
  ) -> Bool {
    (current?.keyword ?? "") == (next?.keyword ?? "")
      && (current?.label ?? "") == (next?.label ?? "")
      && (current?.placeholder ?? "") == (next?.placeholder ?? "")
  }

  private static func appendUnique(_ value: String, to values: inout [String]) {
    guard !value.isEmpty, !values.contains(value) else { return }
    values.append(value)
  }
}

public struct RadiusNativeOmniboxResultSequenceGate: Equatable, Sendable {
  public private(set) var sessionId: String?
  public private(set) var lastAppliedSequence: Int?

  public init(sessionId: String? = nil, lastAppliedSequence: Int? = nil) {
    self.sessionId = sessionId
    self.lastAppliedSequence = lastAppliedSequence
  }

  public mutating func shouldApply(sessionId: String?, sequence: Int?) -> Bool {
    let normalizedSessionId = sessionId?.trimmingCharacters(in: .whitespacesAndNewlines)
    let validSessionId = normalizedSessionId?.isEmpty == false ? normalizedSessionId : nil
    let validSequence = sequence.flatMap { $0 >= 0 ? $0 : nil }
    if let validSessionId, validSessionId != self.sessionId {
      self.sessionId = validSessionId
      lastAppliedSequence = nil
    }
    guard let validSequence else { return true }
    if let lastAppliedSequence, validSequence <= lastAppliedSequence { return false }
    lastAppliedSequence = validSequence
    return true
  }

  public mutating func reset() {
    sessionId = nil
    lastAppliedSequence = nil
  }
}

public struct RadiusNativeOmniboxInteractionState: Equatable, Sendable {
  public private(set) var sessionActive = false
  public private(set) var compositionActive = false
  public private(set) var initialSelectionApplied = false
  public private(set) var deferredUpdate: RadiusNativeOmniboxUpdateRequest?

  public init() {}

  public mutating func beginSession() {
    sessionActive = true
    compositionActive = false
    initialSelectionApplied = false
    deferredUpdate = nil
  }

  public mutating func endSession() {
    sessionActive = false
    compositionActive = false
    initialSelectionApplied = false
    deferredUpdate = nil
  }

  public mutating func noteCompositionStarted() {
    guard sessionActive else { return }
    compositionActive = true
  }

  public mutating func receive(
    update: RadiusNativeOmniboxUpdateRequest,
    isComposing: Bool
  ) -> RadiusNativeOmniboxUpdateRequest? {
    guard sessionActive else { return nil }
    if isComposing { compositionActive = true }
    guard !compositionActive else {
      deferredUpdate = update
      return nil
    }
    return update
  }

  public mutating func finishComposition(
    committedEdit: Bool
  ) -> RadiusNativeOmniboxUpdateRequest? {
    guard sessionActive, compositionActive else { return nil }
    compositionActive = false
    defer { deferredUpdate = nil }
    return committedEdit ? nil : deferredUpdate
  }

  public mutating func claimInitialSelection(
    hasUserEditedInput: Bool,
    editorAvailable: Bool,
    isComposing: Bool
  ) -> Bool {
    guard sessionActive,
      !initialSelectionApplied,
      !hasUserEditedInput,
      editorAvailable,
      !isComposing
    else { return false }
    initialSelectionApplied = true
    return true
  }

  public var permitsCommittedInteraction: Bool {
    sessionActive && !compositionActive
  }
}

public struct RadiusNativeOmniboxAccessibilityAppearance: Equatable, Sendable {
  public let increasedContrast: Bool
  public let reduceMotion: Bool
  public let reduceTransparency: Bool
  public let cardBorderWidth: Double
  public let selectedRowBorderWidth: Double
  public let actionBorderWidth: Double

  public init(increasedContrast: Bool, reduceMotion: Bool, reduceTransparency: Bool = false) {
    self.increasedContrast = increasedContrast
    self.reduceMotion = reduceMotion
    self.reduceTransparency = reduceTransparency
    cardBorderWidth = increasedContrast ? 1 : 0
    selectedRowBorderWidth = increasedContrast ? 1.5 : 0
    actionBorderWidth = increasedContrast ? 1 : 0
  }
}
