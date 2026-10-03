import Foundation

public struct RadiusNativeOmniboxActionPresentation: Equatable, Sendable {
  public let index: Int
  public let title: String
  public let isSwitchToTab: Bool
}

public enum RadiusNativeOmniboxRowIcon: Equatable, Sendable {
  case faviconDataURI(String, fallbackSystemSymbol: String)
  case systemSymbol(String)
  case fileType(RadiusNativeFileIcon)
  case projectFolder
  case terminal
  case none
}

public struct RadiusNativeOmniboxRowPresentation: Equatable, Sendable {
  public let title: String
  public let subtitle: String
  public let affordance: String
  public let actions: [RadiusNativeOmniboxActionPresentation]
  public let icon: RadiusNativeOmniboxRowIcon
  public let isTailSuggestion: Bool
  public let isAnswer: Bool
  public let isEntity: Bool
  public let isSearch: Bool
  public let isDeletable: Bool
  public let contentsPrefix: String

  public init(suggestion: RadiusNativeOmniboxSuggestion, commandHeld: Bool = false) {
    let normalizedType = suggestion.type?.lowercased() ?? ""
    isTailSuggestion = normalizedType == "search-suggest-tail"
    isAnswer =
      (suggestion.answerType ?? 0) > 0
      || !(suggestion.answerHeadline?.isEmpty ?? true)
      || !(suggestion.answerSubhead?.isEmpty ?? true)
    isEntity =
      normalizedType.contains("entity")
      || !(suggestion.entityId?.isEmpty ?? true)
    isSearch =
      normalizedType.contains("search")
      && !normalizedType.contains("history")
      && !normalizedType.contains("bookmark")
      && !normalizedType.contains("url")
      && !normalizedType.contains("current-page")

    let preferredTitle =
      Self.nonempty(suggestion.answerHeadline)
      ?? Self.nonempty(suggestion.title)
      ?? suggestion.url
    title = preferredTitle
    let preferredSubtitle =
      isAnswer
      ? Self.nonempty(suggestion.answerSubhead) ?? Self.nonempty(suggestion.subtitle)
      : Self.nonempty(suggestion.subtitle)
    subtitle =
      (suggestion.isCommandAction && !suggestion.isActionsEmptyState &&
        !(suggestion.actionId?.hasPrefix("files.") == true))
        || isTailSuggestion || preferredSubtitle == preferredTitle
      ? ""
      : preferredSubtitle ?? ""
    contentsPrefix = suggestion.contentsPrefix ?? ""

    if suggestion.hasTakeoverAction == true || isTailSuggestion {
      actions = []
    } else {
      actions = (suggestion.actionHints ?? []).enumerated().compactMap { index, rawTitle in
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return nil }
        return RadiusNativeOmniboxActionPresentation(
          index: index,
          title: title,
          isSwitchToTab: suggestion.actionIsSwitchToTab(at: index)
        )
      }.prefix(7).map { $0 }
    }

    if isTailSuggestion || (!actions.isEmpty && suggestion.isOpenTabSuggestion) {
      affordance = ""
    } else {
      affordance =
        (suggestion.isPaletteAction && ["new-terminal", "new-chat", "new-chat-in-group",
          "new-terminal-in-group", "new-tab-in-group"].contains(suggestion.paletteAction ?? "") &&
          suggestion.affordance != nil && commandHeld ? "Split right" : Self.nonempty(suggestion.affordance))
        ?? (actions.isEmpty
          ? (suggestion.actionHints ?? []).lazy.compactMap(Self.nonempty).first
          : nil)
        ?? ""
    }
    isDeletable = suggestion.deletable == true && !isTailSuggestion

    let fallbackSystemSymbol = Self.systemSymbol(
      suggestion: suggestion,
      title: preferredTitle,
      isAnswer: isAnswer,
      isEntity: isEntity,
      isSearch: isSearch
    )
    if isTailSuggestion {
      icon = .none
    } else if suggestion.isCommandAction, let actionId = suggestion.actionId,
      actionId.hasPrefix("files.open:") {
      icon = .fileType(.resolve(path: String(actionId.dropFirst("files.open:".count))))
    } else if suggestion.isCommandAction, suggestion.actionId == "files.workspace" {
      icon = .projectFolder
    } else if suggestion.isPaletteAction && ["new-terminal", "new-terminal-in-group"].contains(suggestion.paletteAction ?? "") {
      icon = .terminal
    } else if let favicon = Self.nonempty(suggestion.faviconDataUri) {
      icon = .faviconDataURI(favicon, fallbackSystemSymbol: fallbackSystemSymbol)
    } else {
      icon = .systemSymbol(fallbackSystemSymbol)
    }
  }

  private static func nonempty(_ value: String?) -> String? {
    guard let value else { return nil }
    return value.isEmpty ? nil : value
  }

  private static func systemSymbol(
    suggestion: RadiusNativeOmniboxSuggestion,
    title: String,
    isAnswer: Bool,
    isEntity: Bool,
    isSearch: Bool
  ) -> String {
    if suggestion.isCommandAction {
      if suggestion.subaction != nil { return "folder" }
      return RadiusNativeActionIcons.symbol(for: suggestion.actionId)
    }
    if suggestion.isPaletteAction {
      switch suggestion.paletteAction {
      case "new-tab-in-group": return "folder.badge.plus"
      case "new-terminal", "new-terminal-in-group": return "terminal"
      case "new-chat", "new-chat-in-project", "new-chat-in-group": return "bubble.left"
      case "contact-team": return "ellipsis.bubble"
      default: break
      }
    }
    let shortcut = nonempty(suggestion.keyword) ?? title
    let normalized = shortcut.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if normalized.hasPrefix("@bookmark") { return "bookmark" }
    if normalized.hasPrefix("@history") { return "clock.arrow.circlepath" }
    if normalized.hasPrefix("@tabs") { return "rectangle.stack" }
    if normalized.hasPrefix("@page") { return "doc.text.magnifyingglass" }
    if normalized.hasPrefix("@ask") || normalized.hasPrefix("@gemini") { return "sparkles" }
    if isAnswer { return "info.circle" }
    if isEntity { return "person.crop.square" }
    if isSearch { return "magnifyingglass" }
    return "globe"
  }
}
