import Foundation

public struct RadiusNativeOmniboxSuggestion: Codable, Equatable, Sendable {
  public let paletteAction: String?
  public let id: String
  public let title: String
  public let subtitle: String?
  public let url: String
  public let tabId: Int?
  public let contentsPrefix: String?
  public let fillIntoEdit: String?
  public let inlineAutocompletion: String?
  public let type: String?
  public let provider: String?
  public let requestId: String?
  public let faviconDataUri: String?
  public let imageUrl: String?
  public let imageDominantColor: String?
  public let iconUrl: String?
  public let entityId: String?
  public let websiteUri: String?
  public let answerType: Int?
  public let answerHeadline: String?
  public let answerSubhead: String?
  public let suggestionGroupId: Int?
  public let subtypes: [Int]?
  public let actionHints: [String]?
  public let hasTakeoverAction: Bool?
  public let takeoverActionHint: String?
  public let hasTabMatch: Bool?
  public let pedalId: Int?
  public let affordance: String?
  public let allowedToBeDefaultMatch: Bool?
  public let providerDone: Bool?
  public let fromPrevious: Bool?
  public let keyword: String?
  public let keywordMode: Bool?
  public let keywordHint: Bool?
  public let keywordPlaceholder: String?
  public let nativeLineIndex: Int?
  public let deletable: Bool?

  public init(
    id: String,
    title: String,
    paletteAction: String? = nil,
    subtitle: String? = nil,
    url: String = "",
    tabId: Int? = nil,
    contentsPrefix: String? = nil,
    fillIntoEdit: String? = nil,
    inlineAutocompletion: String? = nil,
    type: String? = nil,
    provider: String? = nil,
    requestId: String? = nil,
    faviconDataUri: String? = nil,
    imageUrl: String? = nil,
    imageDominantColor: String? = nil,
    iconUrl: String? = nil,
    entityId: String? = nil,
    websiteUri: String? = nil,
    answerType: Int? = nil,
    answerHeadline: String? = nil,
    answerSubhead: String? = nil,
    suggestionGroupId: Int? = nil,
    subtypes: [Int]? = nil,
    actionHints: [String]? = nil,
    hasTakeoverAction: Bool? = nil,
    takeoverActionHint: String? = nil,
    hasTabMatch: Bool? = nil,
    pedalId: Int? = nil,
    affordance: String? = nil,
    allowedToBeDefaultMatch: Bool? = nil,
    providerDone: Bool? = nil,
    fromPrevious: Bool? = nil,
    keyword: String? = nil,
    keywordMode: Bool? = nil,
    keywordHint: Bool? = nil,
    keywordPlaceholder: String? = nil,
    nativeLineIndex: Int? = nil,
    deletable: Bool? = nil
  ) {
    self.id = id
    self.paletteAction = paletteAction
    self.title = title
    self.subtitle = subtitle
    self.url = url
    self.tabId = tabId
    self.contentsPrefix = contentsPrefix
    self.fillIntoEdit = fillIntoEdit
    self.inlineAutocompletion = inlineAutocompletion
    self.type = type
    self.provider = provider
    self.requestId = requestId
    self.faviconDataUri = faviconDataUri
    self.imageUrl = imageUrl
    self.imageDominantColor = imageDominantColor
    self.iconUrl = iconUrl
    self.entityId = entityId
    self.websiteUri = websiteUri
    self.answerType = answerType
    self.answerHeadline = answerHeadline
    self.answerSubhead = answerSubhead
    self.suggestionGroupId = suggestionGroupId
    self.subtypes = subtypes
    self.actionHints = actionHints
    self.hasTakeoverAction = hasTakeoverAction
    self.takeoverActionHint = takeoverActionHint
    self.hasTabMatch = hasTabMatch
    self.pedalId = pedalId
    self.affordance = affordance
    self.allowedToBeDefaultMatch = allowedToBeDefaultMatch
    self.providerDone = providerDone
    self.fromPrevious = fromPrevious
    self.keyword = keyword
    self.keywordMode = keywordMode
    self.keywordHint = keywordHint
    self.keywordPlaceholder = keywordPlaceholder
    self.nativeLineIndex = nativeLineIndex
    self.deletable = deletable
  }

  public var stableIdentity: String {
    requestId.map { "\($0):\(id)" } ?? id
  }

  public var isPaletteAction: Bool {
    type == "radius-action" &&
      ["new-tab-in-group", "new-terminal", "new-chat"].contains(paletteAction ?? "")
  }

  public var previewValue: String {
    let fill = fillIntoEdit?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !fill.isEmpty { return fill }
    let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !title.isEmpty { return title }
    return url.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  public var submissionValue: String {
    let target = url.trimmingCharacters(in: .whitespacesAndNewlines)
    if !target.isEmpty { return target }
    return fillIntoEdit?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  public var permitsDefaultSelection: Bool {
    allowedToBeDefaultMatch != false
  }

  public var isOpenTabSuggestion: Bool {
    if type == "open-tab" || type == "tab-switch" || hasTabMatch == true {
      return true
    }
    return actionHints?.contains {
      $0.trimmingCharacters(in: .whitespacesAndNewlines)
        .lowercased() == "switch to this tab"
    } == true
  }

  public func actionHint(at index: Int) -> String? {
    guard let actionHints, actionHints.indices.contains(index) else { return nil }
    let hint = actionHints[index].trimmingCharacters(in: .whitespacesAndNewlines)
    return hint.isEmpty ? nil : hint
  }

  public func actionIsSwitchToTab(at index: Int) -> Bool {
    actionHint(at: index)?.lowercased() == "switch to this tab"
  }
}

public struct RadiusNativeOmniboxSelection: Codable, Equatable, Sendable {
  public let line: Int
  public let actionIndex: Int?
  public let state: String
  public let matchId: String?

  public init(
    line: Int,
    actionIndex: Int? = nil,
    state: String = "normal",
    matchId: String? = nil
  ) {
    self.line = line
    self.actionIndex = actionIndex
    self.state = state
    self.matchId = matchId
  }
}

public struct RadiusNativeOmniboxShowRequest: Codable, Equatable, Sendable {
  public let promptId: String
  public let targetTabId: Int?
  public let targetCellId: String?
  public let sourceNativeLayoutRevision: Int?
  public let anchorRect: RadiusNativeBrowserGeometryRect
  public let initialValue: String
  public let selectInitialText: Bool?
  public let initialSelectionStart: Int?
  public let placeholder: String?
  public let accentColor: String?
  public let appearance: String?
  public let scope: RadiusNativeOmniboxScopeIdentity?
  public let suggestions: [RadiusNativeOmniboxSuggestion]?
  public let defaultActions: [RadiusNativeOmniboxSuggestion]?

  public init(
    promptId: String,
    targetTabId: Int? = nil,
    targetCellId: String? = nil,
    sourceNativeLayoutRevision: Int? = nil,
    anchorRect: RadiusNativeBrowserGeometryRect,
    initialValue: String,
    selectInitialText: Bool? = true,
    initialSelectionStart: Int? = nil,
    placeholder: String? = nil,
    accentColor: String? = nil,
    appearance: String? = nil,
    scope: RadiusNativeOmniboxScopeIdentity? = nil,
    suggestions: [RadiusNativeOmniboxSuggestion]? = nil,
    defaultActions: [RadiusNativeOmniboxSuggestion]? = nil
  ) {
    self.promptId = promptId
    self.targetTabId = targetTabId
    self.targetCellId = targetCellId
    self.sourceNativeLayoutRevision = sourceNativeLayoutRevision
    self.anchorRect = anchorRect
    self.initialValue = initialValue
    self.selectInitialText = selectInitialText
    self.initialSelectionStart = initialSelectionStart
    self.placeholder = placeholder
    self.accentColor = accentColor
    self.appearance = appearance
    self.scope = scope
    self.suggestions = suggestions
    self.defaultActions = defaultActions
  }
}

public struct RadiusNativeOmniboxUpdateRequest: Codable, Equatable, Sendable {
  public let appearance: String?
  public let suggestions: [RadiusNativeOmniboxSuggestion]
  public let scope: RadiusNativeOmniboxScopeIdentity?
  public let selection: RadiusNativeOmniboxSelection?
  public let defaultIndex: Int?
  public let defaultMatchChanged: Bool?
  public let resultSeq: Int?
  public let sessionId: String?
  public let done: Bool?

  public init(
    appearance: String? = nil,
    suggestions: [RadiusNativeOmniboxSuggestion],
    scope: RadiusNativeOmniboxScopeIdentity? = nil,
    selection: RadiusNativeOmniboxSelection? = nil,
    defaultIndex: Int? = nil,
    defaultMatchChanged: Bool? = nil,
    resultSeq: Int? = nil,
    sessionId: String? = nil,
    done: Bool? = nil
  ) {
    self.appearance = appearance
    self.suggestions = suggestions
    self.scope = scope
    self.selection = selection
    self.defaultIndex = defaultIndex
    self.defaultMatchChanged = defaultMatchChanged
    self.resultSeq = resultSeq
    self.sessionId = sessionId
    self.done = done
  }
}

public struct RadiusNativeOmniboxSelectedSuggestion: Codable, Equatable, Sendable {
  public let id: String
  public let index: Int
  public let actionIndex: Int?
  public let tabSwitchConfirmed: Bool?
  public let requestId: String?
  public let url: String?
  public let fillIntoEdit: String?
  public let type: String?
  public let nativeLineIndex: Int?

  init(
    suggestion: RadiusNativeOmniboxSuggestion,
    index: Int,
    actionIndex: Int? = nil,
    tabSwitchConfirmed: Bool = false
  ) {
    id = suggestion.id
    self.index = index
    self.actionIndex = actionIndex
    self.tabSwitchConfirmed = tabSwitchConfirmed ? true : nil
    requestId = suggestion.requestId
    url = suggestion.url.isEmpty ? nil : suggestion.url
    fillIntoEdit = suggestion.fillIntoEdit
    type = suggestion.type
    nativeLineIndex = suggestion.nativeLineIndex
  }
}

public struct RadiusNativeOmniboxResponse: Codable, Equatable, Sendable {
  public let commandHeld: Bool?
  public let action: String
  public let value: String?
  public let selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion?

  public init(
    action: String,
    value: String?,
    commandHeld: Bool? = nil,
    selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion? = nil
  ) {
    self.action = action
    self.commandHeld = commandHeld
    self.value = value
    self.selectedSuggestion = selectedSuggestion
  }
}

public struct RadiusNativeOmniboxInputEvent: Codable, Equatable, Sendable {
  public let promptId: String
  public let value: String
  public let type: String?
  public let keywordHintActivated: Bool?
  public let scopeActive: Bool
  public let scope: RadiusNativeOmniboxScopeIdentity?
  public let keywordModeEntryMethod: String?
  public let scopeChanged: Bool?
  public let preventInlineAutocomplete: Bool?
  public let selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion?

  public init(
    promptId: String,
    value: String,
    type: String? = nil,
    keywordHintActivated: Bool? = nil,
    scopeActive: Bool = false,
    scope: RadiusNativeOmniboxScopeIdentity? = nil,
    keywordModeEntryMethod: String? = nil,
    scopeChanged: Bool? = nil,
    preventInlineAutocomplete: Bool? = nil,
    selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion? = nil
  ) {
    self.promptId = promptId
    self.value = value
    self.type = type
    self.keywordHintActivated = keywordHintActivated
    self.scopeActive = scopeActive
    self.scope = scope
    self.keywordModeEntryMethod = keywordModeEntryMethod
    self.scopeChanged = scopeChanged
    self.preventInlineAutocomplete = preventInlineAutocomplete
    self.selectedSuggestion = selectedSuggestion
  }
}

public struct RadiusNativeOmniboxSession: Equatable, Sendable {
  public let promptId: String
  public private(set) var rawValue: String
  public private(set) var userTypedRawValue: String
  public private(set) var scope: RadiusNativeOmniboxScopeIdentity?
  public private(set) var suggestions: [RadiusNativeOmniboxSuggestion]
  public private(set) var selectedIndex: Int?
  public private(set) var selectionHighlightVisible: Bool
  public private(set) var previewingSelection: Bool
  public private(set) var hasUserEditedInput: Bool
  public private(set) var preventInlineAutocomplete: Bool
  public private(set) var confirmedTabSwitchIdentity: String?
  public private(set) var keywordModeEntryMethod: String?
  public private(set) var resultGate = RadiusNativeOmniboxResultSequenceGate()

  private let allowsZeroPrefixResults: Bool
  private let defaultActions: [RadiusNativeOmniboxSuggestion]
  // A complete native-provided value, not a suffix tied to an older query.
  // Matching keystrokes consume this without waiting for the next batch.
  private var inlineCompletionValue: String?

  public init(request: RadiusNativeOmniboxShowRequest, allowsZeroPrefixResults: Bool = false) {
    self.allowsZeroPrefixResults = allowsZeroPrefixResults
    // Cmd+L initially shows a selected address, not the empty-input palette.
    // Keep its actions independently so deletion can reveal them synchronously.
    defaultActions = Array((request.defaultActions ?? request.suggestions ?? []).filter(\.isPaletteAction)
      .prefix(RadiusNativeOmniboxMaximumVisibleSuggestions))
    promptId = request.promptId
    rawValue = request.initialValue
    userTypedRawValue = request.initialValue
    scope = request.scope
    suggestions = []
    selectedIndex = nil
    selectionHighlightVisible = false
    previewingSelection = false
    hasUserEditedInput = false
    preventInlineAutocomplete = false
    confirmedTabSwitchIdentity = nil
    keywordModeEntryMethod = request.scope == nil ? nil : "space-at-end"
    if request.initialValue.isEmpty && !defaultActions.isEmpty {
      suggestions = defaultActions
      selectedIndex = 0
      selectionHighlightVisible = true
    }
  }

  public var displayValue: String {
    displayValue(forRawValue: rawValue)
  }

  public var literalDisplayValue: String {
    displayValue(forRawValue: userTypedRawValue)
  }

  public var selectedSuggestion: RadiusNativeOmniboxSuggestion? {
    guard let selectedIndex, suggestions.indices.contains(selectedIndex) else { return nil }
    return suggestions[selectedIndex]
  }

  public var inlineCompletionSuffix: String {
    guard !previewingSelection, scope == nil, !preventInlineAutocomplete else { return "" }
    guard let inlineCompletionValue else { return "" }
    return RadiusNativeOmniboxBehavior.inlineCompletionSuffix(
      fullValue: inlineCompletionValue, typedValue: literalDisplayValue)
  }

  @discardableResult
  public mutating func apply(_ update: RadiusNativeOmniboxUpdateRequest) -> Bool {
    guard
      resultGate.shouldApply(
        sessionId: update.sessionId,
        sequence: update.resultSeq
      )
    else { return false }

    scope = normalizedScope(update.scope)
    let previousIdentity = selectedSuggestion?.stableIdentity
    let shouldShowSuggestions =
      (!defaultActions.isEmpty && userTypedRawValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) ||
      (allowsZeroPrefixResults && update.sessionId?.isEmpty == false) || (hasUserEditedInput
      && (!userTypedRawValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        || scope != nil))
    suggestions =
      !defaultActions.isEmpty && userTypedRawValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? defaultActions
      : shouldShowSuggestions
      ? Array(update.suggestions.filter { !$0.isPaletteAction }
        .prefix(RadiusNativeOmniboxMaximumVisibleSuggestions))
      : []

    selectedIndex = resolvedSelectionIndex(
      update: update,
      previousIdentity: previousIdentity
    )
    selectionHighlightVisible = selectedIndex != nil
    if selectedSuggestion?.stableIdentity != confirmedTabSwitchIdentity {
      confirmedTabSwitchIdentity = nil
    }
    if previewingSelection {
      applySelectedPreview()
    }
    updateInlineCompletion(update)
    return true
  }

  public mutating func edit(
    displayValue: String,
    preventInlineAutocomplete: Bool = false
  ) -> RadiusNativeOmniboxInputEvent {
    let previousScope = scope
    let previousTypedValue = literalDisplayValue
    let wasPreviewingSelection = previewingSelection
    let nextRawValue = rawValue(forDisplayValue: displayValue)
    rawValue = nextRawValue
    userTypedRawValue = nextRawValue
    previewingSelection = false
    hasUserEditedInput = true
    if !defaultActions.isEmpty {
      if nextRawValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        suggestions = defaultActions
      } else if suggestions.contains(where: \.isPaletteAction) {
        suggestions = []
      }
    }
    self.preventInlineAutocomplete = preventInlineAutocomplete
    selectedIndex = defaultSelectionIndex(in: suggestions)
    selectionHighlightVisible = selectedIndex != nil
    confirmedTabSwitchIdentity = nil
    if scope == nil, let adoptedScope = spaceActivatedScope(for: nextRawValue) {
      scope = adoptedScope
      keywordModeEntryMethod = "space-at-end"
    }
    if preventInlineAutocomplete || wasPreviewingSelection || scope != nil
      || !displayValue.hasPrefix(previousTypedValue) || inlineCompletionSuffix.isEmpty {
      inlineCompletionValue = nil
    }
    return RadiusNativeOmniboxInputEvent(
      promptId: promptId,
      value: nextRawValue,
      type: "input",
      keywordHintActivated: false,
      scopeActive: scope != nil,
      scope: scope,
      keywordModeEntryMethod: keywordModeEntryMethod,
      scopeChanged: previousScope != scope,
      preventInlineAutocomplete: preventInlineAutocomplete
    )
  }

  public mutating func moveSelection(by delta: Int) -> RadiusNativeOmniboxInputEvent? {
    guard !suggestions.isEmpty, delta != 0 else { return nil }
    let count = suggestions.count
    let base =
      selectionHighlightVisible
      ? (selectedIndex ?? (delta > 0 ? -1 : 0))
      : (delta > 0 ? -1 : 0)
    return selectSuggestion(at: (base + delta + count) % count)
  }

  public mutating func selectSuggestion(
    at index: Int
  ) -> RadiusNativeOmniboxInputEvent? {
    guard suggestions.indices.contains(index) else { return nil }
    if !previewingSelection { userTypedRawValue = rawValue }
    selectedIndex = index
    selectionHighlightVisible = true
    previewingSelection = true
    confirmedTabSwitchIdentity = nil
    applySelectedPreview()
    return selectionEvent()
  }

  @discardableResult
  public mutating func confirmSelectedTabSwitchIfAvailable() -> Bool {
    guard selectionHighlightVisible,
      let selectedSuggestion,
      selectedSuggestion.isOpenTabSuggestion
    else { return false }
    confirmedTabSwitchIdentity = selectedSuggestion.stableIdentity
    return true
  }

  public mutating func acceptInlineCompletion() -> RadiusNativeOmniboxInputEvent? {
    let suffix = inlineCompletionSuffix
    guard !suffix.isEmpty else { return nil }
    let completedDisplay = literalDisplayValue + suffix
    rawValue = rawValue(forDisplayValue: completedDisplay)
    userTypedRawValue = rawValue
    preventInlineAutocomplete = true
    previewingSelection = false
    return RadiusNativeOmniboxInputEvent(
      promptId: promptId,
      value: rawValue,
      type: "input",
      keywordHintActivated: false,
      scopeActive: scope != nil,
      scope: scope,
      keywordModeEntryMethod: keywordModeEntryMethod,
      preventInlineAutocomplete: true
    )
  }

  public mutating func activateKeywordHintIfAvailable() -> RadiusNativeOmniboxInputEvent? {
    let candidate: (Int, RadiusNativeOmniboxSuggestion)? = {
      if let selectedIndex,
        suggestions.indices.contains(selectedIndex),
        suggestions[selectedIndex].keywordHint == true
      {
        return (selectedIndex, suggestions[selectedIndex])
      }
      guard let index = suggestions.firstIndex(where: { $0.keywordHint == true }) else {
        return nil
      }
      return (index, suggestions[index])
    }()
    guard let (index, suggestion) = candidate else { return nil }
    let fill = suggestion.fillIntoEdit ?? ""
    let keyword = suggestion.keyword?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let nextRawValue =
      !fill.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? fill
      : (!keyword.isEmpty ? "\(keyword) " : "")
    guard !nextRawValue.isEmpty else { return nil }
    let scopeKeyword =
      nextRawValue
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .split(separator: " ")
      .first
      .map(String.init) ?? keyword
    let scopeLabel = suggestion.title.trimmingCharacters(in: .whitespacesAndNewlines)
    scope = RadiusNativeOmniboxScopeIdentity(
      keyword: scopeKeyword,
      label: nativeScopeLabel(for: suggestion, fallback: scopeLabel),
      placeholder: suggestion.keywordPlaceholder ?? "Enter a word or two"
    )
    keywordModeEntryMethod = "tab"
    rawValue = nextRawValue
    userTypedRawValue = nextRawValue
    selectedIndex = nil
    selectionHighlightVisible = false
    previewingSelection = false
    hasUserEditedInput = true
    confirmedTabSwitchIdentity = nil
    return RadiusNativeOmniboxInputEvent(
      promptId: promptId,
      value: nextRawValue,
      type: "input",
      keywordHintActivated: true,
      scopeActive: true,
      scope: scope,
      keywordModeEntryMethod: keywordModeEntryMethod,
      scopeChanged: true,
      preventInlineAutocomplete: false,
      selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion(
        suggestion: suggestion,
        index: index
      )
    )
  }

  public mutating func restoreLiteralInput() {
    guard previewingSelection else { return }
    previewingSelection = false
    rawValue = userTypedRawValue
  }

  public mutating func clearScope(preservingDisplayValue: Bool) -> RadiusNativeOmniboxInputEvent {
    let previousDisplay = displayValue
    scope = nil
    keywordModeEntryMethod = nil
    let nextRaw = preservingDisplayValue ? previousDisplay : ""
    rawValue = nextRaw
    userTypedRawValue = nextRaw
    selectedIndex = nil
    selectionHighlightVisible = false
    previewingSelection = false
    hasUserEditedInput = true
    confirmedTabSwitchIdentity = nil
    return RadiusNativeOmniboxInputEvent(
      promptId: promptId,
      value: nextRaw,
      type: "input",
      keywordHintActivated: false,
      scopeActive: false,
      scope: nil,
      keywordModeEntryMethod: nil,
      scopeChanged: true,
      preventInlineAutocomplete: true
    )
  }

  public func selectionEvent() -> RadiusNativeOmniboxInputEvent? {
    guard let selectedIndex, let selectedSuggestion else { return nil }
    return RadiusNativeOmniboxInputEvent(
      promptId: promptId,
      value: rawValue.trimmingCharacters(in: .whitespacesAndNewlines),
      type: "selection",
      scopeActive: scope != nil,
      scope: scope,
      keywordModeEntryMethod: keywordModeEntryMethod,
      selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion(
        suggestion: selectedSuggestion,
        index: selectedIndex
      )
    )
  }

  public mutating func deleteSelectedSuggestion() -> RadiusNativeOmniboxInputEvent? {
    guard let selectedIndex,
      let selectedSuggestion,
      selectedSuggestion.deletable == true
    else { return nil }
    let event = RadiusNativeOmniboxInputEvent(
      promptId: promptId,
      value: rawValue.trimmingCharacters(in: .whitespacesAndNewlines),
      type: "delete-suggestion",
      scopeActive: scope != nil,
      scope: scope,
      keywordModeEntryMethod: keywordModeEntryMethod,
      selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion(
        suggestion: selectedSuggestion,
        index: selectedIndex
      )
    )
    suggestions.remove(at: selectedIndex)
    self.selectedIndex =
      suggestions.isEmpty
      ? nil
      : min(selectedIndex, suggestions.count - 1)
    selectionHighlightVisible = self.selectedIndex != nil
    confirmedTabSwitchIdentity = nil
    if previewingSelection {
      if self.selectedIndex == nil {
        restoreLiteralInput()
      } else {
        applySelectedPreview()
      }
    }
    return event
  }

  public func submitResponse(commandHeld: Bool = false) -> RadiusNativeOmniboxResponse? {
    let selected = selectedSuggestion
    let selectedTarget = selected?.submissionValue ?? ""
    let target =
      selectedTarget.isEmpty
      ? rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
      : selectedTarget
    guard !target.isEmpty || selected?.isPaletteAction == true else { return nil }
    let selectedPayload = selected.flatMap { suggestion in
      selectedIndex.map {
        RadiusNativeOmniboxSelectedSuggestion(
          suggestion: suggestion,
          index: $0,
          tabSwitchConfirmed: suggestion.stableIdentity == confirmedTabSwitchIdentity
        )
      }
    }
    return RadiusNativeOmniboxResponse(
      action: "submit",
      value: target,
      commandHeld: selected?.isPaletteAction == true && commandHeld ? true : nil,
      selectedSuggestion: selectedPayload
    )
  }

  public mutating func submitActionResponse(
    suggestionIndex: Int,
    actionIndex: Int
  ) -> RadiusNativeOmniboxResponse? {
    guard suggestions.indices.contains(suggestionIndex) else { return nil }
    let suggestion = suggestions[suggestionIndex]
    let presentation = RadiusNativeOmniboxRowPresentation(suggestion: suggestion)
    guard presentation.actions.contains(where: { $0.index == actionIndex }) else { return nil }
    let target =
      suggestion.submissionValue.isEmpty
      ? rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
      : suggestion.submissionValue
    guard !target.isEmpty else { return nil }
    selectedIndex = suggestionIndex
    selectionHighlightVisible = true
    confirmedTabSwitchIdentity =
      suggestion.actionIsSwitchToTab(at: actionIndex)
      ? suggestion.stableIdentity
      : nil
    return RadiusNativeOmniboxResponse(
      action: "submit",
      value: target,
      selectedSuggestion: RadiusNativeOmniboxSelectedSuggestion(
        suggestion: suggestion,
        index: suggestionIndex,
        actionIndex: actionIndex,
        tabSwitchConfirmed: suggestion.actionIsSwitchToTab(at: actionIndex)
      )
    )
  }

  public func dismissResponse() -> RadiusNativeOmniboxResponse {
    RadiusNativeOmniboxResponse(action: "dismiss", value: nil)
  }

  public func displayValue(forRawValue rawValue: String) -> String {
    guard let keyword = scope?.keyword?.trimmingCharacters(in: .whitespacesAndNewlines),
      !keyword.isEmpty
    else { return rawValue }
    if rawValue == keyword { return "" }
    let prefix = "\(keyword) "
    return rawValue.hasPrefix(prefix) ? String(rawValue.dropFirst(prefix.count)) : rawValue
  }

  public func rawValue(forDisplayValue displayValue: String) -> String {
    guard let keyword = scope?.keyword?.trimmingCharacters(in: .whitespacesAndNewlines),
      !keyword.isEmpty
    else { return displayValue }
    return displayValue.isEmpty ? "\(keyword) " : "\(keyword) \(displayValue)"
  }

  private var inlineSuggestion: RadiusNativeOmniboxSuggestion? {
    // Never inline a lower-ranked result over Chromium's selected default.
    guard let selectedSuggestion, selectedSuggestion.permitsDefaultSelection,
      !(selectedSuggestion.inlineAutocompletion ?? "").isEmpty else { return nil }
    return selectedSuggestion
  }

  private mutating func updateInlineCompletion(_ update: RadiusNativeOmniboxUpdateRequest) {
    guard !previewingSelection, scope == nil, !preventInlineAutocomplete,
      !literalDisplayValue.isEmpty, selectedSuggestion?.permitsDefaultSelection == true else {
      inlineCompletionValue = nil
      return
    }
    if let suggestion = inlineSuggestion {
      let fill = suggestion.fillIntoEdit ?? ""
      let typed = literalDisplayValue
      let suffix = [fill, suggestion.url].lazy.map {
        RadiusNativeOmniboxBehavior.inlineCompletionSuffix(fullValue: $0, typedValue: typed)
      }.first { !$0.isEmpty }
      // An explicit suffix is relative to its originating input. Only use it
      // directly when Chromium supplied no full value to validate against.
      if let suffix = suffix ?? (fill.isEmpty && suggestion.url.isEmpty ? suggestion.inlineAutocompletion : nil),
        !suffix.isEmpty {
        inlineCompletionValue = literalDisplayValue + suffix
        return
      }
    }
    if !RadiusNativeOmniboxBehavior.shouldPreserveInlineCompletion(
      defaultMatchChanged: update.defaultMatchChanged != false,
      inlineActive: inlineCompletionValue != nil,
      typedDisplay: literalDisplayValue, inlineDisplay: inlineCompletionValue) {
      inlineCompletionValue = nil
    }
  }

  private mutating func applySelectedPreview() {
    guard let selectedSuggestion else {
      restoreLiteralInput()
      return
    }
    if selectedSuggestion.isPaletteAction {
      rawValue = userTypedRawValue
      return
    }
    let preview = selectedSuggestion.previewValue
    guard !preview.isEmpty else { return }
    rawValue =
      scope == nil || preview.hasPrefix(scope?.keyword ?? "")
      ? preview
      : rawValue(forDisplayValue: preview)
  }

  private func normalizedScope(
    _ scope: RadiusNativeOmniboxScopeIdentity?
  ) -> RadiusNativeOmniboxScopeIdentity? {
    guard let scope,
      let keyword = scope.keyword?.trimmingCharacters(in: .whitespacesAndNewlines),
      let label = scope.label?.trimmingCharacters(in: .whitespacesAndNewlines),
      !keyword.isEmpty,
      !label.isEmpty
    else { return nil }
    return RadiusNativeOmniboxScopeIdentity(
      keyword: keyword,
      label: label,
      placeholder: scope.placeholder?.trimmingCharacters(in: .whitespacesAndNewlines)
    )
  }

  private func resolvedSelectionIndex(
    update: RadiusNativeOmniboxUpdateRequest,
    previousIdentity: String?
  ) -> Int? {
    if let selection = update.selection {
      if let matchId = selection.matchId,
        let index = suggestions.firstIndex(where: { $0.id == matchId })
      {
        return index
      }
      if suggestions.indices.contains(selection.line) { return selection.line }
    }
    if let defaultIndex = update.defaultIndex,
      suggestions.indices.contains(defaultIndex)
    {
      return defaultIndex
    }
    if let previousIdentity,
      let index = suggestions.firstIndex(where: { $0.stableIdentity == previousIdentity })
    {
      return index
    }
    return defaultSelectionIndex(in: suggestions)
  }

  private func defaultSelectionIndex(
    in suggestions: [RadiusNativeOmniboxSuggestion]
  ) -> Int? {
    suggestions.firstIndex {
      $0.type == "keyword-scope-placeholder" || $0.permitsDefaultSelection
    }
  }

  private func spaceActivatedScope(for value: String) -> RadiusNativeOmniboxScopeIdentity? {
    guard value.hasSuffix(" ") else { return nil }
    let keyword = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !keyword.isEmpty, !keyword.contains(" ") else { return nil }
    if keyword.caseInsensitiveCompare("@tabs") == .orderedSame {
      return .init(keyword: "@tabs", label: "Search Tabs", placeholder: "Search tabs")
    }
    if keyword.caseInsensitiveCompare("@page") == .orderedSame {
      return .init(keyword: "@page", label: "Search Page", placeholder: "Search page")
    }
    guard let suggestion = suggestions.first(where: {
      guard $0.type != "keyword-scope-placeholder" else { return false }
      let candidate = $0.keyword?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      return !candidate.isEmpty
        && candidate.caseInsensitiveCompare(keyword) == .orderedSame
        && ($0.keywordMode == true || $0.keywordHint == true)
    }) else { return nil }
    return .init(
      keyword: keyword,
      label: nativeScopeLabel(for: suggestion, fallback: keyword),
      placeholder: suggestion.keywordPlaceholder ?? "Enter a word or two"
    )
  }

  private func nativeScopeLabel(
    for suggestion: RadiusNativeOmniboxSuggestion,
    fallback: String
  ) -> String {
    let subtitle = suggestion.subtitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if let range = subtitle.range(
      of: "^Press Tab to search\\s+(.+)$",
      options: [.regularExpression, .caseInsensitive]
    ) {
      let prefix = "Press Tab to search "
      let label = String(subtitle[range]).dropFirst(prefix.count)
        .trimmingCharacters(in: .whitespacesAndNewlines)
      if !label.isEmpty { return label }
    }
    let placeholder = suggestion.keywordPlaceholder?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !placeholder.isEmpty { return placeholder }
    let title = suggestion.title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !title.isEmpty { return title }
    return fallback
  }
}
