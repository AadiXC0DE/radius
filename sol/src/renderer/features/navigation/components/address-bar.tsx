import React, { useState, useRef, useCallback, useMemo, useEffect, useLayoutEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Columns2, Download } from 'lucide-react'
import {
  isBlankUrl,
  isValidAddressBarUrl,
  normalizeAddressBarInput,
  parseUrlSegments,
} from '@renderer/features/navigation/lib/url'
import {
  describeSearchError,
  logSearchDebug,
} from '@renderer/features/navigation/lib/search-debug-log'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { useNativeSearchProvider } from '@renderer/features/navigation/hooks/use-native-search-provider'
import {
  buildTypedSearchFallback,
  indexSuggestionsByUrl,
} from '@renderer/features/navigation/lib/omnibar-suggestions'
import {
  StaticUrlDisplay,
} from '@renderer/features/navigation/components/address-bar-overlays'
import type { PendingPermissionPrompt } from '@renderer/features/permissions/use-permission-prompts'
import type { PwaInstallAffordance } from '@renderer/features/pwa/use-pwa-install-affordance'
import BookmarkButton from '@renderer/features/bookmarks/components/bookmark-button'
import Tooltip from '@renderer/components/native-tooltip'
import type { UseBookmarkStateResult } from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import type { SiteMenuAction } from '@shared/site-menu/contracts'
import type {
  OmnibarOverlayShowResponse,
  OmnibarSuggestionSessionState,
  OmnibarOverlaySuggestion,
} from '@shared/omnibar-overlay/contracts'
import {
  extractSearchTermsFromUrl,
  getBuiltInSearchProviderForSearchUrl,
  resolveProfileSearchProvider,
  type SearchProvider,
} from '@shared/navigation/intent'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'
import { useDragOrClick } from '@renderer/shared/hooks/use-drag-or-click'

const OPEN_ACTIVE_SPLIT_MENU_EVENT = 'browser-shell:open-active-split-menu'
const FOCUS_ACTIVE_ADDRESS_BAR_EVENT = 'browser-shell:focus-active-address-bar'
const MAX_OMNIBAR_SUGGESTION_ROWS = 6

type OmniboxSuggestionResult = {
  requestId: string
  done?: boolean
  keywordSpaceTriggeringEnabled?: boolean
  suggestions: Array<{
    matchId: string
    type: string
    provider?: string
    contents: string
    description: string
    destinationUrl: string
    fillIntoEdit: string
    inlineAutocompletion?: string
    allowedToBeDefaultMatch?: boolean
    providerDone?: boolean
    fromPrevious?: boolean
    session?: OmnibarSuggestionSessionState
    faviconUrl?: string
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
    keyword?: string
    keywordMode?: boolean
    keywordHint?: boolean
    keywordPlaceholder?: string
    deletable?: boolean
  }>
}

function isOpenTabSuggestion(
  suggestion: string | Pick<OmnibarOverlaySuggestion, 'type' | 'hasTabMatch' | 'actionHints'> | undefined,
): boolean {
  const type = typeof suggestion === 'string' ? suggestion : suggestion?.type
  return type === 'open-tab' || type === 'tab-switch'
    || (typeof suggestion === 'object' && Boolean(suggestion.hasTabMatch))
    || (typeof suggestion === 'object' && Boolean(suggestion.actionHints?.some((hint) =>
      hint.trim().toLowerCase() === 'switch to this tab')))
}

function isExtensionKeywordSuggestion(type: string | undefined): boolean {
  return type === 'extension-keyword' || type === 'extension-keyword-suggestion'
}

function isEntitySuggestion(item: { type?: string; entityId?: string; websiteUri?: string }): boolean {
  return Boolean(item.type?.includes('entity') || item.entityId || item.websiteUri)
}

function isGenericSearchSuggestion(item: {
  type?: string
  keywordMode?: boolean
  keywordHint?: boolean
}): boolean {
  return Boolean(
    item.type?.includes('search') &&
    !item.keywordMode &&
    !item.keywordHint &&
    !isExtensionKeywordSuggestion(item.type),
  )
}

function formatSuggestionUrlSnippet(value: string | undefined): string {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return ''

  const parseUrl = (candidate: string): URL | null => {
    try {
      return new URL(candidate)
    } catch {
      return null
    }
  }

  const parsed = parseUrl(trimmed) ?? parseUrl(`https://${trimmed}`)
  if (parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return parsed.hostname.replace(/^www\./i, '')
  }
  if (parsed) {
    return trimmed.split(/[?#]/)[0]
  }

  const withoutScheme = trimmed.replace(/^[a-z][a-z\d+\-.]*:\/\//i, '')
  return withoutScheme.split(/[/?#]/)[0]?.replace(/^www\./i, '') || trimmed
}

function isHttpWebsiteUrl(value: string | undefined): boolean {
  try {
    const parsed = new URL(String(value ?? '').trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function normalizeSearchSuggestionKey(value: string | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

function searchSuggestionKey(suggestion: OmnibarOverlaySuggestion): string | null {
  if (!suggestion.type?.includes('search')) return null
  const title = normalizeSearchSuggestionKey(suggestion.title)
  const subtitle = normalizeSearchSuggestionKey(suggestion.subtitle)
  if (!title || !subtitle.endsWith(' search')) return null
  return `${subtitle}:${title}`
}

function dedupeSearchSuggestions(
  suggestions: readonly OmnibarOverlaySuggestion[],
): OmnibarOverlaySuggestion[] {
  const seen = new Set<string>()
  return suggestions.filter((suggestion) => {
    const key = searchSuggestionKey(suggestion)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

type OmniboxKeywordModeEntryMethod =
  | 'tab'
  | 'space-at-end'
  | 'space-in-middle'
  | 'question-mark'
  | 'selected-suggestion'

function normalizeSuggestionMatchUrl(value: string | undefined): string {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return ''
  try {
    return new URL(trimmed).href
  } catch {
    return trimmed
  }
}

function findOpenTabSuggestionTarget(
  suggestion: OmnibarOverlaySuggestion | undefined,
  tabs: readonly BrowserTab[],
  activeTabId: number | null,
): BrowserTab | null {
  if (!suggestion || !isOpenTabSuggestion(suggestion)) return null
  const targets = new Set([
    normalizeSuggestionMatchUrl(suggestion.url),
    normalizeSuggestionMatchUrl(suggestion.fillIntoEdit),
  ].filter(Boolean))
  if (targets.size === 0) return null
  return tabs.find((tab) => {
    if (tab.tabId === activeTabId || tab.browserTabId === activeTabId) return false
    return targets.has(normalizeSuggestionMatchUrl(tab.url))
  }) ?? null
}

function keywordModePrefixForValue(
  value: string,
  suggestions: readonly OmnibarOverlaySuggestion[],
): string | null {
  if (!value) return null
  const keywordHint = suggestions.find((suggestion) => {
    if (!suggestion.keywordHint) return false
    if (suggestion.fillIntoEdit && suggestion.fillIntoEdit === value) return true
    return Boolean(suggestion.keyword && `${suggestion.keyword} ` === value)
  })
  return keywordHint ? value : null
}

function findSubmittedNativeSuggestion(
  response: OmnibarOverlayShowResponse,
  submittedValue: string,
  suggestions: readonly OmnibarOverlaySuggestion[],
  suggestionsByValue: ReadonlyMap<string, OmnibarOverlaySuggestion>,
): { suggestion: OmnibarOverlaySuggestion | undefined; index: number } {
  const selected = response.selectedSuggestion
  if (selected) {
    const indexedCandidate = suggestions[selected.index]
    if (
      indexedCandidate &&
      indexedCandidate.id === selected.id &&
      (!selected.requestId || indexedCandidate.requestId === selected.requestId)
    ) {
      return { suggestion: indexedCandidate, index: selected.index }
    }

    const selectedIndex = suggestions.findIndex((suggestion) =>
      suggestion.id === selected.id &&
      (!selected.requestId || suggestion.requestId === selected.requestId),
    )
    if (selectedIndex >= 0) {
      return { suggestion: suggestions[selectedIndex], index: selectedIndex }
    }
  }

  const fallbackSuggestion = suggestionsByValue.get(submittedValue)
  if (!fallbackSuggestion) return { suggestion: undefined, index: -1 }

  const fallbackIndex = suggestions.findIndex((suggestion) =>
    suggestion === fallbackSuggestion ||
    (
      suggestion.id === fallbackSuggestion.id &&
      suggestion.requestId === fallbackSuggestion.requestId
    ),
  )
  return { suggestion: fallbackSuggestion, index: fallbackIndex }
}

function copyAddressBarUrl(event: React.ClipboardEvent<HTMLInputElement>, value: string): void {
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'about:blank') return
  event.clipboardData.setData('text/plain', trimmed)
  event.preventDefault()
}

// `cv.omnibox` (= `wc.omnibox`) is a thin request/response wrapper around
// chromium's `AutocompleteController`. The exposed surface is:
//
//   - `suggest({input, focusType, currentUrl, ...}) -> Promise<{requestId, suggestions[]}>`
//     Resolves once with the FINAL batch — i.e. only after every provider
//     (history, bookmark, search, …) has reported. Typical round-trip is
//     ~200–300ms even on warm cache.
//   - `stopSuggest(requestId)` — politely tell chromium we're done. Only
//     callable AFTER `suggest()` has resolved, since we don't have the id
//     until then; cannot be used to abort a still-in-flight call.
//   - `recordSelection({requestId, matchId, index, disposition})` —
//     attribution for ranking improvements.
//
// Three things chromium's omnibox has internally but that are NOT surfaced:
//
//   1. Streaming results. Real chromium fires `OnResultChanged` multiple
//      times per query (synchronous providers within ms, async providers
//      later). We only see the final batch. That's why every keystroke
//      otherwise has nothing to render until ~250ms after typing pauses.
//   2. Supersede-on-new-input. `AutocompleteController::Start()` implicitly
//      cancels the previous query; the wrapped API treats every `suggest()`
//      as an independent request, so we have to handle stale-resolution
//      races ourselves (see `latestQueryRef` below).
//   3. A synchronous "what-you-typed" primer. Chromium emits a typed match
//      synchronously so the top row tracks the input with zero perceivable
//      latency; our wrapper only delivers it inside the final batch.
//
// As a result, this file works around (1) and (3) by maintaining a local
// typed-search fallback (see `buildTypedSearchFallback`) that we push to
// the overlay synchronously on every input event, and works around (2) by
// dropping `suggest()` resolutions whose query no longer matches what the
// user is currently looking at (see `latestQueryRef`). If the platform
// ever exposes a streaming `cv.omnibox` session API
// (`startSession({onResultChanged, onDone}) -> {update(input), close()}`),
// both workarounds can be removed.
type OmniboxCapableWebContents = WebContentsHandle & {
  omnibox?: {
    startZeroSuggestPrefetch?: (params?: { currentUrl?: string }) => void
    suggest: (params: {
      input: string
      cursorPosition?: number
      focusType?: 'typed' | 'zero-suggest'
      currentUrl?: string
      preventInlineAutocomplete?: boolean
      preferKeyword?: boolean
      allowExactKeywordMatch?: boolean
      keywordModeEntryMethod?: OmniboxKeywordModeEntryMethod
      waitForDone?: boolean
      maxResults?: number
    }) => Promise<OmniboxSuggestionResult>
    stopSuggest?: (requestId: string) => void
    recordSelection?: (selection: {
      requestId: string
      matchId: string
      index: number
      disposition: 'current-tab' | 'switch-to-tab'
    }) => Promise<void>
    openSelection?: (selection: {
      requestId: string
      matchId: string
      index: number
      disposition: 'current-tab' | 'switch-to-tab'
    }) => Promise<{
      handled: boolean
      openedUrl: string
      alternateNavUrl: string
      disposition: string
      destinationUrlEnteredWithoutScheme: boolean
      destinationUrlEnteredWithHttpScheme: boolean
      command: string
      error: string
    }>
    executeAction?: (selection: {
      requestId: string
      matchId: string
      index: number
      actionIndex?: number
      disposition: 'current-tab' | 'switch-to-tab'
    }) => Promise<{
      handled: boolean
      actionId: number
      pedalId: number
      actionHint: string
      openedUrl: string
      command: string
      error: string
    }>
    deleteSuggestion?: (deletion: {
      requestId: string
      matchId: string
      index: number
    }) => Promise<boolean>
  }
}

type SecurityCapableWebContents = WebContentsHandle & {
  security?: {
    getThreatProtectionState?: () => Promise<{
      enabled?: boolean
      rules?: unknown[]
      allowRules?: unknown[]
      lookalikeTargets?: unknown[]
      visitedLookalikeTargets?: unknown[]
    }>
    pruneExpiredThreatRules?: () => Promise<number>
    pruneExpiredThreatAllowRules?: () => Promise<number>
  }
}

// Single icon button that doubles as:
//   1. The site-info / site-settings menu trigger (renderer-side React popover).
//   2. The anchor for the native macOS NSPopover used by `cv.permissions`.
//
// Both surfaces should originate from the same icon so the user never sees the
// permission popover anchored to a different chrome element than the site
// menu. Reports its rect via `registerPermissionAnchor` whenever a permission
// is pending and re-measures on layout / resize / hover state changes.
function SiteSettingsIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M40,88H73a32,32,0,0,0,62,0h81a8,8,0,0,0,0-16H135a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16Zm64-24A16,16,0,1,1,88,80,16,16,0,0,1,104,64ZM216,168H199a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16h97a32,32,0,0,0,62,0h17a8,8,0,0,0,0-16Zm-48,24a16,16,0,1,1,16-16A16,16,0,0,1,168,192Z" />
    </svg>
  )
}

interface SiteMenuTriggerButtonProps {
  pendingPermission: PendingPermissionPrompt | null
  registerPermissionAnchor?: (rect: DOMRect | null) => void
  siteMenuOpen: boolean
  onClick: () => void
}
const SiteMenuTriggerButton = React.forwardRef<HTMLButtonElement, SiteMenuTriggerButtonProps>(
  function SiteMenuTriggerButton(
    { pendingPermission, registerPermissionAnchor, siteMenuOpen, onClick },
    ref,
  ) {
    const localRef = useRef<HTMLButtonElement | null>(null)
    const setRefs = useCallback(
      (node: HTMLButtonElement | null) => {
        localRef.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      },
      [ref],
    )

    useLayoutEffect(() => {
      if (!pendingPermission || !registerPermissionAnchor) return
      const node = localRef.current
      if (!node) {
        registerPermissionAnchor(null)
        return
      }
      registerPermissionAnchor(node.getBoundingClientRect())
      return () => registerPermissionAnchor(null)
    }, [pendingPermission, registerPermissionAnchor])

    const ariaLabel = pendingPermission
      ? `${pendingPermission.kind} permission requested for ${pendingPermission.host}`
      : 'Site settings'

    return (
      <Tooltip title={ariaLabel}>
        <button
          ref={setRefs}
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="menu"
          aria-expanded={siteMenuOpen}
          className={`flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-transparent text-[var(--theme-fg-muted)] transition-colors hover:bg-[var(--browser-chrome-hover-bg)] hover:text-[var(--theme-fg-primary)] ${
            siteMenuOpen ? 'bg-[var(--browser-chrome-hover-bg)] text-[var(--theme-fg-primary)]' : ''
          }`}
          onMouseDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onClick()
          }}
        >
          <SiteSettingsIcon className="size-[16px]" />
        </button>
      </Tooltip>
    )
  },
)

interface AddressBarProps {
  url: string
  displayTitle?: string | null
  displaySubtitle?: string | null
  displayPathLabel?: string | null
  displayPathLabelTrailingSlash?: boolean
  isLoading: boolean
  progress: number
  onSubmit: (value: string) => void
  webContents?: WebContentsHandle | null
  onReload?: () => void
  /**
   * Active permission prompt, if any. When set the address bar renders a
   * small indicator icon at the right of the URL field; the native
   * NSPopover anchors to that icon via `registerPermissionAnchor`.
   */
  pendingPermission?: PendingPermissionPrompt | null
  registerPermissionAnchor?: (rect: DOMRect | null) => void
  pwaInstall?: PwaInstallAffordance
  // Site-menu wiring. Optional so address-bar consumers without a contentview
  // (rare, but possible during tear-out adoption) keep working.
  onCopyLink?: () => Promise<void> | void
  onShare?: () => Promise<void> | void
  onClearCache?: () => Promise<void> | void
  onClearCookies?: () => Promise<void> | void
  onOpenAdvancedSettings?: () => void
  getAdsBlocked?: () => Promise<boolean>
  setAdsBlocked?: (blocked: boolean) => Promise<void>
  getAutoPipEnabled?: () => Promise<boolean>
  setAutoPipEnabled?: (enabled: boolean) => Promise<void>
  bookmark?: UseBookmarkStateResult
  tabs?: BrowserTab[]
  activeTabId?: number | null
  onPopoverPreviewTab?: (tabId: number | null) => void
  onSwitchToTab?: (tabId: number) => Promise<void> | void
  onSplitWithTab?: (tabId: number) => Promise<void> | void
  onSplitWithNewTab?: () => Promise<void> | void
  shortcutsEnabled?: boolean
}

export default function AddressBar({
  url,
  displayTitle = null,
  displaySubtitle = null,
  displayPathLabel = null,
  displayPathLabelTrailingSlash = false,
  isLoading,
  progress,
  onSubmit,
  webContents,
  onReload,
  pendingPermission = null,
  registerPermissionAnchor,
  pwaInstall,
  onCopyLink,
  onShare,
  onClearCache,
  onClearCookies,
  onOpenAdvancedSettings,
  getAdsBlocked,
  setAdsBlocked,
  getAutoPipEnabled,
  setAutoPipEnabled,
  bookmark,
  tabs = [],
  activeTabId = null,
  onPopoverPreviewTab,
  onSwitchToTab,
  onSplitWithTab,
  onSplitWithNewTab,
  shortcutsEnabled = true,
}: AddressBarProps) {
  const LOADING_SHRINK_DELAY_MS = 120
  const [isHovered, setIsHovered] = useState(false)
  const [siteMenuOpen, setSiteMenuOpen] = useState(false)
  const [splitMenuOpen, setSplitMenuOpen] = useState(false)
  const [shouldShrinkLoadingBar, setShouldShrinkLoadingBar] = useState(false)
  const siteMenuButtonRef = useRef<HTMLButtonElement>(null)
  const splitMenuButtonRef = useRef<HTMLButtonElement>(null)
  const pwaInstallAvailable = Boolean(pwaInstall?.available)
  const siteMenuAvailable = Boolean(
    onCopyLink
      && onShare
      && onClearCache
      && onClearCookies
      && onOpenAdvancedSettings
      && getAdsBlocked
      && setAdsBlocked
      && getAutoPipEnabled
      && setAutoPipEnabled,
  )

  const inputRef = useRef<HTMLInputElement>(null)
  const currentProfile = useCurrentProfile()
  const profileSearchProvider = useMemo(
    () => resolveProfileSearchProvider(currentProfile as { searchProvider?: Partial<SearchProvider> | null } | null),
    [currentProfile],
  )
  const searchProvider = useNativeSearchProvider(webContents, profileSearchProvider)
  const addressBarRootRef = useRef<HTMLDivElement>(null)
  const nativeOmnibarOpenRef = useRef(false)
  const nativeOmnibarPromptRef = useRef<string | null>(null)
  const nativeOmnibarInputUnsubscribeRef = useRef<(() => void) | null>(null)
  const nativeSuggestionsRef = useRef<OmnibarOverlaySuggestion[]>([])
  const nativeSuggestionByUrlRef = useRef(new Map<string, OmnibarOverlaySuggestion>())
  const lastSearchDescriptionRef = useRef('Google Search')
  const suggestDebounceRef = useRef<number | null>(null)
  const activeSuggestRequestRef = useRef<string | null>(null)
  const latestOmnibarInputRef = useRef('')
  const latestOmnibarInputVersionRef = useRef(0)
  const keywordSpaceTriggeringEnabledRef = useRef(true)
  const nativeKeywordModeRef = useRef<{
    entryMethod: OmniboxKeywordModeEntryMethod
    prefix: string
  } | null>(null)
  // Tracks the most recent (trimmed) query the user has typed into the
  // overlay. Used to drop stale `omnibox.suggest` responses whose `input`
  // no longer matches what the user is currently looking at — without it,
  // a slow in-flight suggest from a previous keystroke would overwrite
  // the fresh typed-search fallback with an older (shorter) first-row
  // title before the new debounced request lands. See the doc block on
  // `OmniboxCapableWebContents` above for why this workaround is needed.
  const latestQueryRef = useRef<string>('')
  const previousActiveTabIdRef = useRef(activeTabId)

  const storeNativeSuggestions = useCallback((suggestions: OmnibarOverlaySuggestion[]) => {
    nativeSuggestionsRef.current = suggestions
    nativeSuggestionByUrlRef.current = indexSuggestionsByUrl(suggestions)
  }, [])

  const clampedProgress = Math.max(0, Math.min(1, progress))
  const addressBarDisplayValue = useMemo(() => {
    const title = displayTitle?.trim()
    if (!title) return ''
    const subtitle = displaySubtitle?.trim()
    return subtitle ? `${title} / ${subtitle}` : title
  }, [displaySubtitle, displayTitle])

  useEffect(() => {
    lastSearchDescriptionRef.current = `${searchProvider.name} Search`
  }, [searchProvider.name])

  const clearNativeSuggestState = useCallback(() => {
    if (suggestDebounceRef.current !== null) {
      window.clearTimeout(suggestDebounceRef.current)
      suggestDebounceRef.current = null
    }
    if (activeSuggestRequestRef.current) {
      ;(webContents as OmniboxCapableWebContents | null)?.omnibox?.stopSuggest?.(
        activeSuggestRequestRef.current,
      )
      activeSuggestRequestRef.current = null
    }
  }, [webContents])

  const hideNativeOmnibar = useCallback((reason: string) => {
    const promptId = nativeOmnibarPromptRef.current
    clearNativeSuggestState()
    nativeOmnibarInputUnsubscribeRef.current?.()
    nativeOmnibarInputUnsubscribeRef.current = null

    if (!nativeOmnibarOpenRef.current || !promptId) {
      return
    }

    nativeOmnibarOpenRef.current = false
    nativeOmnibarPromptRef.current = null
    storeNativeSuggestions([])
    latestQueryRef.current = ''
    latestOmnibarInputRef.current = ''
    nativeKeywordModeRef.current = null
    latestOmnibarInputVersionRef.current += 1
    inputRef.current?.blur()

    void window.browserShell.hideOmnibarOverlay({ promptId }).catch((error) => {
      console.warn('[address-bar] native omnibar hide failed', { reason, error })
    })
  }, [clearNativeSuggestState, storeNativeSuggestions])

  useEffect(() => {
    return () => {
      hideNativeOmnibar('unmount')
    }
  }, [hideNativeOmnibar])

  useEffect(() => {
    if (previousActiveTabIdRef.current === activeTabId) {
      return
    }

    previousActiveTabIdRef.current = activeTabId
    hideNativeOmnibar('active-tab-change')
  }, [activeTabId, hideNativeOmnibar])

  useEffect(() => {
    if (!isLoading || clampedProgress < 1) {
      setShouldShrinkLoadingBar(false)
      return
    }

    const timer = window.setTimeout(() => {
      setShouldShrinkLoadingBar(true)
    }, LOADING_SHRINK_DELAY_MS)

    return () => {
      window.clearTimeout(timer)
    }
  }, [clampedProgress, isLoading])

  useEffect(() => {
    const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    if (!omnibox?.startZeroSuggestPrefetch || !url || url === 'about:blank') {
      return
    }
    omnibox.startZeroSuggestPrefetch({ currentUrl: url })
  }, [url, webContents])

  const segments = useMemo(() => parseUrlSegments(url), [url])
  const loadNativeSuggestions = useCallback(
    async (
      promptId: string,
      query: string,
      options: {
        focusType?: 'typed' | 'zero-suggest'
        inputVersion?: number
        preventInlineAutocomplete?: boolean
      } = {},
    ): Promise<OmnibarOverlaySuggestion[] | null> => {
      const capableWebContents = webContents as OmniboxCapableWebContents | null
      const omnibox = capableWebContents?.omnibox
      const input = query
      const trimmed = query.trim()
      const focusType = options.focusType ?? (input ? 'typed' : 'zero-suggest')
      const inputVersion = options.inputVersion ?? latestOmnibarInputVersionRef.current
      if (!trimmed) {
        storeNativeSuggestions([])
        return []
      }
      const keywordMode = nativeKeywordModeRef.current
      const keywordModeEntryMethod =
        keywordMode && input.startsWith(keywordMode.prefix)
          ? keywordMode.entryMethod
          : undefined
      const preferKeyword = Boolean(keywordModeEntryMethod)
      const isCurrentRequest = () =>
        nativeOmnibarPromptRef.current === promptId &&
        latestOmnibarInputRef.current === input &&
        latestOmnibarInputVersionRef.current === inputVersion
      const fallbackSearchSuggestion = (): OmnibarOverlaySuggestion[] =>
        buildTypedSearchFallback({
          id: `${promptId}:typed-search`,
          query: trimmed,
          searchDescription: lastSearchDescriptionRef.current,
        })
      if (!omnibox?.suggest) {
        logSearchDebug('H3', 'address-bar.suggest.unavailable', 'wc.omnibox unavailable', {
          hasWebContents: Boolean(webContents),
          keys: webContents ? Object.keys(webContents).sort() : [],
        })
        const fallback = fallbackSearchSuggestion()
        storeNativeSuggestions(fallback)
        return fallback
      }
      let result: OmniboxSuggestionResult
      try {
        const suggestParams = {
          input,
          cursorPosition: input.length,
          focusType,
          currentUrl: url,
          preventInlineAutocomplete: options.preventInlineAutocomplete === true,
          preferKeyword,
          allowExactKeywordMatch: true,
          waitForDone: focusType === 'zero-suggest',
          maxResults: MAX_OMNIBAR_SUGGESTION_ROWS,
          ...(keywordModeEntryMethod ? { keywordModeEntryMethod } : {}),
        }
        result = await omnibox.suggest(suggestParams)
        if (
          focusType === 'typed' &&
          result.done === false &&
          result.suggestions.some((item) =>
            isExtensionKeywordSuggestion(item.type) ||
            item.provider === 'extension-omnibox'
          ) &&
          isCurrentRequest()
        ) {
          result = await omnibox.suggest({
            ...suggestParams,
            waitForDone: true,
          })
        }
      } catch (error) {
        logSearchDebug('H3', 'address-bar.suggest.error', 'wc.omnibox suggestions failed', {
          query: trimmed,
          error: describeSearchError(error),
        })
        const fallback = fallbackSearchSuggestion()
        storeNativeSuggestions(fallback)
        return fallback
      }
      if (!isCurrentRequest()) return null
      keywordSpaceTriggeringEnabledRef.current =
        result.keywordSpaceTriggeringEnabled !== false
      activeSuggestRequestRef.current = result.requestId || null
      logSearchDebug('H3', 'address-bar.suggest.result', 'wc.omnibox suggestions resolved', {
        query: input,
        count: result.suggestions.length,
        types: result.suggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS).map((item) => item.type),
      })
      const visibleNativeSuggestions = result.suggestions
        .filter((item) => !isEntitySuggestion(item))
        .slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
      const suggestions = await Promise.all(visibleNativeSuggestions.map(async (item, index): Promise<OmnibarOverlaySuggestion> => {
        const isPageLike = item.type.includes('history') ||
          item.type.includes('bookmark') ||
          item.type.includes('url') ||
          item.type.includes('current-page') ||
          isOpenTabSuggestion(item)
        const isAnswer = (item.answerType ?? 0) > 0 ||
          Boolean(item.answerHeadline || item.answerSubhead)
        const isSearch = item.type.includes('search') && !isPageLike
        const isGenericSearch = isGenericSearchSuggestion(item)
        const searchText = item.fillIntoEdit || item.contents || input.trim()
        const destinationUrl = isGenericSearch
          ? normalizeAddressBarInput(searchText, isValidAddressBarUrl, { searchProvider })
          : item.destinationUrl
        const searchHistoryProvider = getBuiltInSearchProviderForSearchUrl(destinationUrl)
        const searchHistoryText = extractSearchTermsFromUrl(destinationUrl)
        const isSearchEngineHistorySuggestion = Boolean(
          isPageLike &&
          searchHistoryProvider &&
          searchHistoryText,
        )
        const keywordLabel = item.keywordPlaceholder || item.description || item.keyword
        const actionHint = item.actionHints?.find((hint) => hint.trim().length > 0) ||
          item.takeoverActionHint
        const primaryImageUrl = item.imageUrl || item.iconUrl
        const searchSuggestionHasWebsiteFavicon =
          isSearch &&
          (
            isValidAddressBarUrl(searchText) ||
            (!isGenericSearch && isHttpWebsiteUrl(destinationUrl))
          )
        let faviconDataUri: string | undefined
        if (!isSearch || isAnswer || primaryImageUrl || searchSuggestionHasWebsiteFavicon) {
          const fallbackFavicon = (() => {
            try {
              const parsed = new URL(destinationUrl)
              return parsed.protocol === 'http:' || parsed.protocol === 'https:'
                ? `${parsed.origin}/favicon.ico`
                : undefined
            } catch {
              return undefined
            }
          })()
          faviconDataUri =
            getCachedFaviconDataUri(primaryImageUrl || item.faviconUrl || fallbackFavicon) ??
            (await ensureFaviconDataUri(primaryImageUrl || item.faviconUrl || fallbackFavicon) ?? undefined)
        }
        const title = isAnswer && item.answerHeadline
          ? item.answerHeadline
          : isSearchEngineHistorySuggestion
          ? searchHistoryText || destinationUrl
          : isPageLike
          ? item.description || item.contents || destinationUrl
          : item.contents || item.fillIntoEdit || destinationUrl
        const subtitle = item.keywordHint && keywordLabel
          ? `Press Tab to search ${keywordLabel}`
          : isAnswer
          ? item.answerSubhead || item.description || item.contents
          : isSearchEngineHistorySuggestion
          ? `${searchHistoryProvider?.name ?? searchProvider.name} Search`
          : isPageLike
          ? formatSuggestionUrlSnippet(destinationUrl)
          : item.keywordMode && keywordLabel
          ? keywordLabel
          : isGenericSearch
          ? `${searchProvider.name} Search`
          : item.description
        const affordance = actionHint ||
          (isAnswer ? 'Answer' : undefined)
        if (isSearch && subtitle) {
          lastSearchDescriptionRef.current = subtitle
        }
        return {
          id: item.matchId || `${result.requestId}:${index}`,
          title,
          subtitle,
          url: destinationUrl,
          fillIntoEdit: item.fillIntoEdit,
          inlineAutocompletion: item.inlineAutocompletion,
          type: isSearchEngineHistorySuggestion ? 'search-history' : item.type,
          provider: item.provider,
          requestId: isGenericSearch ? undefined : result.requestId,
          allowedToBeDefaultMatch: item.allowedToBeDefaultMatch,
          providerDone: item.providerDone,
          fromPrevious: item.fromPrevious,
          session: item.session,
          faviconDataUri,
          imageUrl: item.imageUrl,
          imageDominantColor: item.imageDominantColor,
          iconUrl: item.iconUrl,
          answerType: item.answerType,
          answerHeadline: item.answerHeadline,
          answerSubhead: item.answerSubhead,
          suggestionGroupId: item.suggestionGroupId,
          subtypes: item.subtypes,
          actionHints: item.actionHints,
          hasTakeoverAction: item.hasTakeoverAction,
          takeoverActionHint: item.takeoverActionHint,
          hasTabMatch: item.hasTabMatch,
          pedalId: item.pedalId,
          affordance,
          keyword: item.keyword,
          keywordMode: item.keywordMode,
          keywordHint: item.keywordHint,
          keywordPlaceholder: item.keywordPlaceholder,
          deletable: item.deletable,
        }
      }))
      const finalSuggestions = suggestions.length > 0
        ? dedupeSearchSuggestions(suggestions)
        : fallbackSearchSuggestion()
      if (!isCurrentRequest()) return null
      storeNativeSuggestions(finalSuggestions)
      return finalSuggestions
    },
    [searchProvider, storeNativeSuggestions, url, webContents],
  )

  // Load real omnibox suggestions for `query`, then push them to the open
  // overlay if it still belongs to `targetPromptId`. Returns `null` when the
  // guard fails (overlay closed or replaced) so callers can skip success
  // logging in that case.
  const requestNativeOmnibarUpdate = useCallback(
    async (
      targetPromptId: string,
      query: string,
      options: { inputVersion?: number; preventInlineAutocomplete?: boolean } = {},
    ): Promise<{ count: number; updated: boolean } | null> => {
      const next = await loadNativeSuggestions(targetPromptId, query, options)
      if (!next) return null
      if (nativeOmnibarPromptRef.current !== targetPromptId) return null
      // Drop stale results whose query no longer matches what the user
      // has typed; otherwise an older in-flight suggest would briefly
      // overwrite the fresh fallback with a shorter first-row title.
      if (latestQueryRef.current !== query.trim()) {
        return null
      }
      const updated = await window.browserShell.updateOmnibarOverlay({
        promptId: targetPromptId,
        suggestions: next,
      })
      return { count: next.length, updated: Boolean(updated) }
    },
    [loadNativeSuggestions],
  )

  const dispatchSiteMenuAction = useCallback(
    async (action: SiteMenuAction | null) => {
      if (!action) return
      switch (action) {
        case 'share':
          await onShare?.()
          return
        case 'copy-link':
          await onCopyLink?.()
          return
        case 'toggle-ads': {
          if (!getAdsBlocked || !setAdsBlocked) return
          const current = await getAdsBlocked()
          await setAdsBlocked(!current)
          return
        }
        case 'toggle-auto-pip': {
          if (!getAutoPipEnabled || !setAutoPipEnabled) return
          const current = await getAutoPipEnabled()
          await setAutoPipEnabled(!current)
          return
        }
        case 'clear-cache':
          await onClearCache?.()
          return
        case 'clear-cookies':
          await onClearCookies?.()
          return
        case 'open-advanced-settings':
          onOpenAdvancedSettings?.()
          return
        case 'open-threat-protection-settings':
          onSubmit('chrome://settings/security')
          return
        case 'prune-expired-threat-rules': {
          const security = (webContents as SecurityCapableWebContents | null)?.security
          if (!security) return
          try {
            await security.pruneExpiredThreatRules?.()
            await security.pruneExpiredThreatAllowRules?.()
          } catch (error) {
            console.error('[address-bar] prune expired threat rules failed', error)
          }
          return
        }
        case 'show-certificate': {
          try {
            const result = await window.browserShell.showSiteCertificatePanel({ url })
            if (!result.shown) {
              console.warn('[address-bar] certificate panel not shown', result.reason)
            }
          } catch (error) {
            console.error('[address-bar] certificate panel failed', error)
          }
          return
        }
      }
    },
    [
      getAdsBlocked,
      getAutoPipEnabled,
      onClearCache,
      onClearCookies,
      onCopyLink,
      onOpenAdvancedSettings,
      onSubmit,
      onShare,
      setAdsBlocked,
      setAutoPipEnabled,
      url,
      webContents,
    ],
  )

  const handleOpenSplitMenu = useCallback(async () => {
    if (splitMenuOpen) return
    const node = splitMenuButtonRef.current ?? addressBarRootRef.current
    if (!node) return

    await Promise.all(tabs.map((tab) => ensureFaviconDataUri(tab.favicons[0])))

    const rect = node.getBoundingClientRect()
    const promptId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `split-with-tab:${crypto.randomUUID()}`
        : `split-with-tab:${Math.random().toString(36).slice(2)}-${Date.now()}`
    const unsubscribePreview = onPopoverPreviewTab
      ? window.browserShell.onTabSearchHoverPreview((payload) => {
          if (payload.promptId !== promptId) return
          onPopoverPreviewTab(payload.tabId)
        })
      : null

    setSplitMenuOpen(true)
    try {
      const response = await window.browserShell.showSplitWithTabMenu({
        promptId,
        anchorRect: {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
        tabs: tabs.filter((tab) => tab.tabId !== activeTabId).map((tab) => ({
          tabId: tab.tabId,
          title: getBrowserTabChromeTitle(tab),
          url: tab.url || '',
          faviconDataUri: getCachedFaviconDataUri(tab.favicons[0]) ?? null,
          active: tab.tabId === activeTabId,
        })),
      })
      if (response.action === 'select' && typeof response.tabId === 'number') {
        await onSplitWithTab?.(response.tabId)
      } else if (response.action === 'new-tab') {
        await onSplitWithNewTab?.()
      }
    } catch (error) {
      console.error('[address-bar] split-with-tab menu failed', error)
    } finally {
      unsubscribePreview?.()
      onPopoverPreviewTab?.(null)
      setSplitMenuOpen(false)
    }
  }, [activeTabId, onPopoverPreviewTab, onSplitWithNewTab, onSplitWithTab, splitMenuOpen, tabs])

  useEffect(() => {
    const handleOpenActiveSplitMenu = () => {
      if (!shortcutsEnabled) return
      void handleOpenSplitMenu()
    }
    window.addEventListener(OPEN_ACTIVE_SPLIT_MENU_EVENT, handleOpenActiveSplitMenu)
    return () => {
      window.removeEventListener(OPEN_ACTIVE_SPLIT_MENU_EVENT, handleOpenActiveSplitMenu)
    }
  }, [handleOpenSplitMenu, shortcutsEnabled])

  const handleOpenSiteMenu = useCallback(async () => {
    if (!siteMenuAvailable) return
    const node = siteMenuButtonRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const screenX = Math.round(window.screenX + rect.left)
    const screenY = Math.round(window.screenY + rect.bottom + 4)

    let host = ''
    let secure = false
    try {
      const parsed = new URL(url)
      host = parsed.hostname
      secure = parsed.protocol === 'https:' || parsed.protocol === 'wss:'
    } catch {
      // Leave defaults for unparseable URLs (e.g. about:blank).
    }

    let adsBlocked = false
    try {
      adsBlocked = (await getAdsBlocked?.()) ?? false
    } catch {
      adsBlocked = false
    }

    let autoPip = false
    try {
      autoPip = (await getAutoPipEnabled?.()) ?? false
    } catch {
      autoPip = false
    }

    let threatProtection:
      | {
          enabled: boolean
          threatRuleCount: number
          allowRuleCount: number
          lookalikeTargetCount: number
          visitedLookalikeTargetCount: number
        }
      | undefined
    try {
      const state = await (webContents as SecurityCapableWebContents | null)
        ?.security
        ?.getThreatProtectionState?.()
      if (state) {
        threatProtection = {
          enabled: Boolean(state.enabled),
          threatRuleCount: Array.isArray(state.rules) ? state.rules.length : 0,
          allowRuleCount: Array.isArray(state.allowRules) ? state.allowRules.length : 0,
          lookalikeTargetCount: Array.isArray(state.lookalikeTargets) ? state.lookalikeTargets.length : 0,
          visitedLookalikeTargetCount: Array.isArray(state.visitedLookalikeTargets)
            ? state.visitedLookalikeTargets.length
            : 0,
        }
      }
    } catch {
      threatProtection = undefined
    }

    setSiteMenuOpen(true)
    try {
      const result = await window.browserShell.showSiteMenu({
        url,
        host,
        secure,
        adsBlocked,
        autoPip,
        threatProtection,
        screenX,
        screenY,
      })
      await dispatchSiteMenuAction(result?.action ?? null)
    } catch (error) {
      console.error('[address-bar] site menu failed', error)
    } finally {
      setSiteMenuOpen(false)
    }
  }, [dispatchSiteMenuAction, getAdsBlocked, getAutoPipEnabled, siteMenuAvailable, url, webContents])

  const handleNativeOmniboxActionCommand = useCallback(async (command: string): Promise<boolean> => {
    switch (command) {
      case '':
        return true
      case 'share':
        await onShare?.()
        return true
      case 'clear-browsing-data':
      case 'clear-browsing-data-incognito':
        onSubmit('chrome://settings/clearBrowserData')
        return true
      case 'manage-passwords':
        onSubmit('chrome://password-manager/passwords')
        return true
      default:
        console.warn('[address-bar] unsupported native omnibox action command', command)
        return false
    }
  }, [onShare, onSubmit])

  const handleNativeOmnibar = useCallback(async (): Promise<boolean> => {
    if (nativeOmnibarOpenRef.current) return true
    const node = addressBarRootRef.current
    if (!node || !window.browserShell?.showOmnibarOverlay) return false

    const opensAsEmptyInput = isBlankUrl(url) || url.startsWith('browser-shell://newtab')
    const rawInitialValue = opensAsEmptyInput ? '' : url
    const initialValue = addressBarDisplayValue || rawInitialValue
    const isShowingFriendlyUrlValue = Boolean(addressBarDisplayValue && addressBarDisplayValue !== rawInitialValue)
    const rect = node.getBoundingClientRect()
    const rootStyles = getComputedStyle(document.documentElement)
    const frameStyles = addressBarRootRef.current
      ? getComputedStyle(addressBarRootRef.current)
      : null
    const accentColor =
      frameStyles?.getPropertyValue('--profile-loader-color').trim() ||
      frameStyles?.getPropertyValue('--profile-color').trim() ||
      rootStyles.getPropertyValue('--theme-accent').trim() ||
      undefined
    const promptId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `omnibar:${crypto.randomUUID()}`
        : `omnibar:${Math.random().toString(36).slice(2)}-${Date.now()}`

    nativeOmnibarOpenRef.current = true
    nativeOmnibarPromptRef.current = promptId
    latestQueryRef.current = initialValue.trim()
    latestOmnibarInputRef.current = initialValue
    nativeKeywordModeRef.current = null
    latestOmnibarInputVersionRef.current += 1
    const initialInputVersion = latestOmnibarInputVersionRef.current
    inputRef.current?.blur()
    // Build a synchronous typed-search fallback so the overlay can open
    // immediately with at least one suggestion. Real suggestions stream in
    // via updateOmnibarOverlay below, in parallel with the show call.
    const currentPageSuggestions: OmnibarOverlaySuggestion[] = isShowingFriendlyUrlValue
      ? [
          {
            id: `${promptId}:current-chat`,
            title: displayTitle?.trim() || addressBarDisplayValue,
            subtitle: displaySubtitle?.trim() || 'Chat',
            url,
            fillIntoEdit: addressBarDisplayValue,
            type: 'current-page',
          },
        ]
      : []
    const suggestions = currentPageSuggestions.length > 0
      ? currentPageSuggestions
      : buildTypedSearchFallback({
          id: `${promptId}:typed-search`,
          query: initialValue,
          searchDescription: lastSearchDescriptionRef.current,
        })
    storeNativeSuggestions(suggestions)
    // Kick off real suggestion load in parallel; update overlay when ready.
    if (!isShowingFriendlyUrlValue) {
      void requestNativeOmnibarUpdate(promptId, initialValue, {
        inputVersion: initialInputVersion,
      }).catch((error) => {
        console.warn('[address-bar] initial parallel suggestions failed', error)
      })
    }
    if (nativeOmnibarPromptRef.current !== promptId) {
      return true
    }
    const unsubscribeInput = window.browserShell.onOmnibarOverlayInput((event) => {
      if (event.promptId !== promptId) return
      if (suggestDebounceRef.current !== null) {
        window.clearTimeout(suggestDebounceRef.current)
        suggestDebounceRef.current = null
      }
      if (event.type === 'delete-suggestion') {
        void (async () => {
          const selectedSuggestion = event.selectedSuggestion
          const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
          if (!selectedSuggestion?.requestId || !selectedSuggestion.id || !omnibox?.deleteSuggestion) {
            return
          }
          const deleted = await omnibox.deleteSuggestion({
            requestId: selectedSuggestion.requestId,
            matchId: selectedSuggestion.id,
            index: selectedSuggestion.index,
          })
          if (!deleted || nativeOmnibarPromptRef.current !== promptId) return
          const remaining = nativeSuggestionsRef.current.filter((suggestion) =>
            suggestion.id !== selectedSuggestion.id ||
            suggestion.requestId !== selectedSuggestion.requestId
          )
          storeNativeSuggestions(remaining)
          await window.browserShell.updateOmnibarOverlay({
            promptId,
            suggestions: remaining,
          })
          const refreshed = await loadNativeSuggestions(promptId, latestOmnibarInputRef.current)
          if (!refreshed || nativeOmnibarPromptRef.current !== promptId) return
          await window.browserShell.updateOmnibarOverlay({
            promptId,
            suggestions: refreshed,
          })
        })().catch((error) => {
          console.warn('[address-bar] native omnibar suggestion deletion failed', error)
        })
        return
      }
      const nextValue = event.value
      const trimmedNextValue = nextValue.trim()
      latestQueryRef.current = trimmedNextValue
      latestOmnibarInputRef.current = nextValue
      const keywordModePrefix = keywordModePrefixForValue(nextValue, nativeSuggestionsRef.current)
      if (
        keywordModePrefix &&
        (event.keywordHintActivated || keywordSpaceTriggeringEnabledRef.current)
      ) {
        nativeKeywordModeRef.current = {
          entryMethod: event.keywordHintActivated ? 'tab' : 'space-at-end',
          prefix: keywordModePrefix,
        }
      } else if (keywordModePrefix && !event.keywordHintActivated) {
        nativeKeywordModeRef.current = null
      } else if (
        nativeKeywordModeRef.current &&
        !nextValue.startsWith(nativeKeywordModeRef.current.prefix)
      ) {
        nativeKeywordModeRef.current = null
      }
      latestOmnibarInputVersionRef.current += 1
      const inputVersion = latestOmnibarInputVersionRef.current
      if (!trimmedNextValue) {
        storeNativeSuggestions([])
        void window.browserShell.updateOmnibarOverlay({
          promptId,
          suggestions: [],
        })
        return
      }
      if (isShowingFriendlyUrlValue && trimmedNextValue === initialValue.trim()) {
        storeNativeSuggestions(suggestions)
        void window.browserShell.updateOmnibarOverlay({
          promptId,
          suggestions,
        })
        return
      }
      const fallbackSuggestions = buildTypedSearchFallback({
        id: `${promptId}:typed-search`,
        query: nextValue,
        searchDescription: lastSearchDescriptionRef.current,
      })
      if (fallbackSuggestions.length > 0) {
        storeNativeSuggestions(fallbackSuggestions)
        void window.browserShell.updateOmnibarOverlay({
          promptId,
          suggestions: fallbackSuggestions,
        })
      }
      suggestDebounceRef.current = window.setTimeout(() => {
        suggestDebounceRef.current = null
        void requestNativeOmnibarUpdate(promptId, nextValue, {
          inputVersion,
          preventInlineAutocomplete: event.preventInlineAutocomplete === true,
        })
          .then((result) => {
            if (!result) return
            console.info('[address-bar] native omnibar update', {
              query: nextValue.trim(),
              count: result.count,
              updated: result.updated,
            })
          })
          .catch((error) => {
            console.warn('[address-bar] native omnibar suggestions failed', error)
          })
      }, 50)
    })
    nativeOmnibarInputUnsubscribeRef.current = unsubscribeInput
    try {
      const response = await window.browserShell.showOmnibarOverlay({
        promptId,
        anchorRect: {
          x: rect.left - 32,
          y: rect.top - 14,
          width: rect.width + 32,
          height: 456,
        },
        initialValue,
        placeholder: opensAsEmptyInput ? '' : 'Search or enter URL',
        accentColor,
        suggestions,
      })

      const responseAction = response.action as string
      if (responseAction === 'fallback') return false
      if (responseAction === 'chat') {
        const wc = webContents as (OmniboxCapableWebContents & {
          internalPages?: { send?: (channel: string, payload?: unknown) => void }
        }) | null
        if (url.startsWith('browser-shell://newtab')) {
          wc?.internalPages?.send?.('newtab:focus-input')
        } else {
          onSubmit('browser-shell://newtab')
          window.setTimeout(() => {
            wc?.internalPages?.send?.('newtab:focus-input')
          }, 120)
        }
        return true
      }
      if (responseAction === 'submit') {
        const trimmed = (response.value ?? '').trim()
        if (!trimmed) return true
        const selectedNativeSuggestion = findSubmittedNativeSuggestion(
          response,
          trimmed,
          nativeSuggestionsRef.current,
          nativeSuggestionByUrlRef.current,
        )
        const selectedSuggestion = selectedNativeSuggestion.suggestion
        const openTabTarget = findOpenTabSuggestionTarget(selectedSuggestion, tabs, activeTabId)
        const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
        const disposition = openTabTarget ? 'switch-to-tab' : 'current-tab'
        const selectionPayload = selectedSuggestion?.requestId &&
          selectedSuggestion.id &&
          selectedNativeSuggestion.index >= 0
          ? {
              requestId: selectedSuggestion.requestId,
              matchId: selectedSuggestion.id,
              index: selectedNativeSuggestion.index,
              disposition,
            } as const
          : null
        const recordSelectionSafely = async () => {
          if (!selectionPayload || !omnibox?.recordSelection) return
          try {
            await omnibox.recordSelection(selectionPayload)
          } catch (error) {
            console.warn('[address-bar] native omnibox selection recording failed', error)
          }
        }
        if (
          selectedSuggestion?.hasTakeoverAction &&
          selectionPayload &&
          omnibox?.executeAction
        ) {
          const actionResult = await omnibox.executeAction({
            ...selectionPayload,
            actionIndex: -1,
          })
          if (actionResult.handled) {
            await recordSelectionSafely()
            if (actionResult.command) {
              await handleNativeOmniboxActionCommand(actionResult.command)
            }
            return true
          }
          console.warn('[address-bar] native omnibox action was not handled', actionResult.error)
        }
        if (selectionPayload && isExtensionKeywordSuggestion(selectedSuggestion?.type)) {
          await recordSelectionSafely()
          return true
        }
        if (openTabTarget) {
          await onSwitchToTab?.(openTabTarget.tabId)
          return true
        }
        if (selectionPayload && selectedSuggestion?.requestId && omnibox?.openSelection) {
          const openResult = await omnibox.openSelection(selectionPayload)
          if (openResult.handled) {
            if (openResult.command) {
              await handleNativeOmniboxActionCommand(openResult.command)
            }
            return true
          }
          console.warn('[address-bar] native omnibox selection was not opened', openResult.error)
        }
        if (selectionPayload) {
          await recordSelectionSafely()
        }
        if (trimmed === url) {
          onReload?.()
          return true
        }
        if (isShowingFriendlyUrlValue && trimmed === initialValue.trim()) {
          onReload?.()
          return true
        }
        const nativeTarget = selectedSuggestion?.requestId && selectedSuggestion.url
          ? selectedSuggestion.url
          : ''
        onSubmit(nativeTarget || normalizeAddressBarInput(
          trimmed,
          isValidAddressBarUrl,
          { searchProvider },
        ))
      }
      return true
    } catch (error) {
      console.error('[address-bar] native omnibar overlay failed', error)
      return false
    } finally {
      unsubscribeInput()
      if (nativeOmnibarInputUnsubscribeRef.current === unsubscribeInput) {
        nativeOmnibarInputUnsubscribeRef.current = null
      }
      clearNativeSuggestState()
      if (nativeOmnibarPromptRef.current === promptId) {
        nativeOmnibarOpenRef.current = false
        nativeOmnibarPromptRef.current = null
        nativeKeywordModeRef.current = null
        storeNativeSuggestions([])
      }
    }
  }, [
    activeTabId,
    addressBarDisplayValue,
    displaySubtitle,
    displayTitle,
    handleNativeOmniboxActionCommand,
    clearNativeSuggestState,
    loadNativeSuggestions,
    onReload,
    onSubmit,
    onSwitchToTab,
    requestNativeOmnibarUpdate,
    searchProvider,
    storeNativeSuggestions,
    tabs,
    url,
    webContents,
  ])

  const handleFocus = useCallback(() => {
    void (async () => {
      await handleNativeOmnibar()
    })()
  }, [handleNativeOmnibar])

  // Cmd+L is owned once by BrowserFrame and fanned out here. In split
  // mode every cell has an AddressBar, so only the active cell should
  // answer the broadcast.
  useEffect(() => {
    const handleFocusActiveAddressBar = () => {
      if (!shortcutsEnabled) return
      handleFocus()
    }
    window.addEventListener(FOCUS_ACTIVE_ADDRESS_BAR_EVENT, handleFocusActiveAddressBar)
    return () => {
      window.removeEventListener(FOCUS_ACTIVE_ADDRESS_BAR_EVENT, handleFocusActiveAddressBar)
    }
  }, [handleFocus, shortcutsEnabled])

  const handleBlur = useCallback(() => {
    clearNativeSuggestState()
  }, [clearNativeSuggestState])

  // Click vs drag classifier on the URL bar surface. A short press
  // opens the omnibar (same as the existing focus path); a press that
  // moves past the threshold hands off to AppKit's native window drag
  // so the user can reposition the window. We deliberately drive the
  // omnibar from this `onClick` rather than the input's `onFocus` so a
  // drag never accidentally pops the overlay before the gesture is
  // classified. The keyboard Cmd+L path still goes through
  // `handleFocus` above.
  const { onPointerDown: handleSurfacePointerDown } = useDragOrClick({
    onClick: () => {
      void handleNativeOmnibar()
    },
    onDragStart: ({ screenX, screenY }) => {
      void window.browserShell.beginWindowDrag({ screenX, screenY })
    },
  })

  const addressBarBackgroundClass = 'bg-[var(--theme-surface-input)] group-hover:bg-[var(--address-bar-hover-bg)]'

  const loadingTintStyle =
    isLoading
      ? {
          backgroundColor:
            'color-mix(in srgb, var(--theme-surface-input) 92%, var(--profile-loader-color, var(--profile-color)) 8%)',
        }
      : undefined

  const inactiveHoverStyle = {
    '--address-bar-hover-bg': 'color-mix(in srgb, var(--theme-surface-input) 70%, var(--theme-fg-primary) 4%)',
    borderColor: 'transparent',
  } as React.CSSProperties

  const addressBarSurfaceStyle = { ...inactiveHoverStyle, ...loadingTintStyle }

  const addressBarSurface = (
    <>
      <div
        className={`relative z-20 flex h-[31px] select-none items-center overflow-hidden rounded-[9px] border transition-colors ${addressBarBackgroundClass}`}
        style={addressBarSurfaceStyle}
        onPointerDown={handleSurfacePointerDown}
        // Marker so the parent BrowserTopBar gesture's tree walk
        // skips when the press starts on us — this surface owns its
        // own click-vs-drag classifier (above) and we don't want both
        // gestures racing the same `pointerdown`.
        data-no-window-drag
      >
        <StaticUrlDisplay
          displayTitle={displayTitle}
          displaySubtitle={displaySubtitle}
          displayPathLabel={displayPathLabel}
          displayPathLabelTrailingSlash={displayPathLabelTrailingSlash}
          url={url}
          segments={segments}
          isHovered={isHovered}
        />

        <input
          ref={inputRef}
          aria-label="Address bar"
          // `select-none` + `selection:bg-transparent` suppress the
          // browser's text-selection highlight that would otherwise
          // streak across the bar while the user press-and-drags it
          // to reposition the window. The input renders transparent
          // text anyway (StaticUrlDisplay shows the visible URL on a
          // sibling layer); copying the address goes through the site
          // menu's "Copy Link" action.
          className={`absolute inset-0 z-0 h-full w-full select-none bg-transparent text-[14px] text-transparent outline-none placeholder:text-(--theme-fg-disabled) selection:bg-transparent transition-[padding] duration-100 ease-out ${
            pendingPermission ? 'pl-3.5 pr-41' : pwaInstallAvailable ? 'pl-3.5 pr-34' : 'pl-3.5 pr-28'
          }`}
          value={url}
          onBlur={handleBlur}
          onCopy={(event) => copyAddressBarUrl(event, url)}
          placeholder={isBlankUrl(url) ? 'Search or enter URL' : ''}
          readOnly
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
        />

        {(() => {
          const showActionIcons = isHovered || siteMenuOpen || splitMenuOpen || Boolean(pendingPermission) || pwaInstallAvailable
          return (
          <div
            className={`absolute right-1.5 top-1/2 z-20 flex -translate-y-1/2 items-center gap-0.5 transition-opacity duration-100 ease-out ${
              showActionIcons ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
            aria-hidden={!showActionIcons}
          >
            {pwaInstallAvailable && (
              <Tooltip title={`Install ${pwaInstall?.appName || 'app'}`}>
                <button
                  type="button"
                  aria-label={`Install ${pwaInstall?.appName || 'app'}`}
                  className="flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-transparent text-(--theme-fg-muted) transition-colors hover:bg-(--browser-chrome-hover-bg) hover:text-(--theme-fg-primary) disabled:cursor-default disabled:opacity-60"
                  disabled={pwaInstall?.installing}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                  }}
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    void pwaInstall?.install()
                  }}
                >
                  <Download className="size-[16px]" />
                </button>
              </Tooltip>
            )}
            {bookmark && <BookmarkButton {...bookmark} />}
            <Tooltip title="Split with tab" shortcutId="tabs.split">
              <button
                ref={splitMenuButtonRef}
                type="button"
                aria-label="Split with tab"
                aria-haspopup="menu"
                aria-expanded={splitMenuOpen}
                className={`flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-transparent text-(--theme-fg-muted) transition-colors hover:bg-(--browser-chrome-hover-bg) hover:text-(--theme-fg-primary) ${
                  splitMenuOpen ? 'bg-(--browser-chrome-hover-bg) text-(--theme-fg-primary)' : ''
                }`}
                onMouseDown={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                }}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  void handleOpenSplitMenu()
                }}
              >
                <Columns2 className="h-[16px] w-[20px]" strokeWidth={1} />
              </button>
            </Tooltip>
            {siteMenuAvailable && (
              <SiteMenuTriggerButton
                ref={siteMenuButtonRef}
                pendingPermission={pendingPermission}
                registerPermissionAnchor={registerPermissionAnchor}
                siteMenuOpen={siteMenuOpen}
                onClick={() => {
                  void handleOpenSiteMenu()
                }}
              />
            )}
          </div>
          )
        })()}

        <AnimatePresence initial={false} mode="wait">
          {isLoading && (
            <motion.div
              key="loading"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20"
              initial={{ opacity: 0 }}
              animate={{
                opacity: 1,
                scaleX: shouldShrinkLoadingBar ? 0.22 : 1,
              }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 170, damping: 24, mass: 0.9 }}
              style={{ transformOrigin: 'right bottom' }}
            >
              <motion.div
                className="absolute inset-x-0 h-5 origin-left will-change-transform"
                style={{
                  bottom: '0px',
                  transformOrigin: 'left bottom',
                }}
                initial={false}
                animate={{ scaleX: clampedProgress }}
                transition={{ type: 'spring', stiffness: 240, damping: 28, mass: 0.7 }}
              >
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(to top, color-mix(in srgb, var(--profile-loader-color, var(--profile-color)) 56%, white) 0 2px, color-mix(in srgb, var(--profile-loader-color, var(--profile-color)) 34%, transparent) 2px, color-mix(in srgb, var(--profile-loader-color, var(--profile-color)) 12%, transparent) 8px, transparent 100%)',
                    clipPath: 'polygon(0 100%, 0 92%, 100% 46%, 100% 100%)',
                    WebkitMaskImage:
                      'linear-gradient(90deg, rgba(0,0,0,0) 0, rgba(0,0,0,0.18) 4px, rgba(0,0,0,0.48) 9px, rgba(0,0,0,0.82) 15px, rgba(0,0,0,1) 22px, rgba(0,0,0,1) calc(100% - 30px), rgba(0,0,0,0.92) calc(100% - 22px), rgba(0,0,0,0.72) calc(100% - 15px), rgba(0,0,0,0.42) calc(100% - 8px), rgba(0,0,0,0.16) calc(100% - 3px), rgba(0,0,0,0) 100%)',
                    maskImage:
                      'linear-gradient(90deg, rgba(0,0,0,0) 0, rgba(0,0,0,0.18) 4px, rgba(0,0,0,0.48) 9px, rgba(0,0,0,0.82) 15px, rgba(0,0,0,1) 22px, rgba(0,0,0,1) calc(100% - 30px), rgba(0,0,0,0.92) calc(100% - 22px), rgba(0,0,0,0.72) calc(100% - 15px), rgba(0,0,0,0.42) calc(100% - 8px), rgba(0,0,0,0.16) calc(100% - 3px), rgba(0,0,0,0) 100%)',
                    transformOrigin: 'left bottom',
                  }}
                />
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

    </>
  )

  return (
    <div
      ref={addressBarRootRef}
      className="relative group w-full"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className="group w-full">
        {addressBarSurface}
      </div>
    </div>
  )
}
