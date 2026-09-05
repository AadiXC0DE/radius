export const OMNIBAR_OVERLAY_SHOW_CHANNEL = 'browser-shell:omnibar-overlay:show'
export const OMNIBAR_OVERLAY_AVAILABILITY_CHANNEL = 'browser-shell:omnibar-overlay:availability'
export const OMNIBAR_OVERLAY_HIDE_CHANNEL = 'browser-shell:omnibar-overlay:hide'
export const OMNIBAR_OVERLAY_UPDATE_CHANNEL = 'browser-shell:omnibar-overlay:update'
export const OMNIBAR_OVERLAY_INPUT_EVENT = 'browser-shell:omnibar-overlay:input'

export interface OmnibarSuggestionSessionState {
  zeroPrefixEnabled: boolean
  numZeroPrefixSuggestionsShown: number
  zeroPrefixSuggestionsShownInSession: boolean
  typedSuggestionsShownInSession: boolean
  zeroPrefixSearchSuggestionsShownInSession: boolean
  zeroPrefixUrlSuggestionsShownInSession: boolean
  typedSearchSuggestionsShownInSession: boolean
  typedUrlSuggestionsShownInSession: boolean
  contextualSearchSuggestionsShownInSession: boolean
  lensActionShownInSession: boolean
}

export interface OmnibarOverlaySuggestion {
  id: string
  title: string
  subtitle?: string
  url: string
  tabId?: number
  contentsPrefix?: string
  fillIntoEdit?: string
  inlineAutocompletion?: string
  type?: string
  provider?: string
  requestId?: string
  faviconDataUri?: string
  imageUrl?: string
  imageDominantColor?: string
  iconUrl?: string
  entityId?: string
  websiteUri?: string
  answerType?: number
  answerHeadline?: string
  answerSubhead?: string
  suggestionGroupId?: number
  subtypes?: number[]
  actionHints?: string[]
  hasTakeoverAction?: boolean
  takeoverActionHint?: string
  hasTabMatch?: boolean
  pedalId?: number
  affordance?: string
  allowedToBeDefaultMatch?: boolean
  providerDone?: boolean
  fromPrevious?: boolean
  session?: OmnibarSuggestionSessionState
  keyword?: string
  keywordMode?: boolean
  keywordHint?: boolean
  keywordPlaceholder?: string
  nativeLineIndex?: number
  deletable?: boolean
}

export interface OmnibarOverlayScope {
  keyword: string
  label: string
  placeholder?: string
}

export interface OmnibarOverlaySelection {
  line: number
  actionIndex?: number
  state: 'normal' | 'keyword' | 'action'
  matchId?: string
}

export interface OmnibarOverlayShowRequest {
  promptId: string
  anchorRect: {
    x: number
    y: number
    width: number
    height: number
  }
  initialValue: string
  selectInitialText?: boolean
  initialSelectionStart?: number
  placeholder?: string
  accentColor?: string
  appearance?: 'light' | 'dark'
  scope?: OmnibarOverlayScope | null
  suggestions?: OmnibarOverlaySuggestion[]
}

export interface OmnibarOverlaySelectedSuggestion {
  id: string
  index: number
  actionIndex?: number
  tabSwitchConfirmed?: boolean
  requestId?: string
  url?: string
  fillIntoEdit?: string
  type?: string
  nativeLineIndex?: number
}

export interface OmnibarOverlayShowResponse {
  action: 'submit' | 'chat' | 'dismiss' | 'fallback'
  value: string | null
  restorePageFocus?: boolean
  selectedSuggestion?: OmnibarOverlaySelectedSuggestion | null
}

export interface OmnibarOverlayHideRequest {
  promptId: string
}

export interface OmnibarOverlayUpdateRequest {
  promptId: string
  appearance?: 'light' | 'dark'
  suggestions: OmnibarOverlaySuggestion[]
  scope?: OmnibarOverlayScope | null
  selection?: OmnibarOverlaySelection | null
  defaultIndex?: number | null
  /** Whether Chromium changed the default inline-eligible match. */
  defaultMatchChanged?: boolean
  /** Monotonic native AutocompleteController sequence for this session. */
  resultSeq?: number
  /** Native AutocompleteController session that owns resultSeq. */
  sessionId?: string
  /** Whether Chromium considers this result snapshot final for the input. */
  done?: boolean
}

export interface OmnibarOverlayInputEvent {
  promptId: string
  value: string
  type?: 'input' | 'delete-suggestion' | 'selection'
  keywordHintActivated?: boolean
  preventInlineAutocomplete?: boolean
  selectedSuggestion?: OmnibarOverlaySelectedSuggestion | null
}
