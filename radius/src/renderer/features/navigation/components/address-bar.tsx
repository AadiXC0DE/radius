import React, { useState, useRef, useCallback, useMemo, useEffect, useLayoutEffect } from 'react'
import { recordFocusDebug } from '@renderer/features/navigation/lib/focus-debug-log'
import { AnimatePresence, LazyMotion, domAnimation, m } from 'framer-motion'
import { Columns2, Download, Info, Search } from 'lucide-react'
import {
  isBlankUrl,
  isValidAddressBarUrl,
  normalizeAddressBarInput,
  parseUrlSegments,
} from '@renderer/features/navigation/lib/url'
import {
  describeSearchError,
  logOmniboxKeywordDebug,
  logSearchDebug,
} from '@renderer/features/navigation/lib/search-debug-log'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { useNativeSearchProvider } from '@renderer/features/navigation/hooks/use-native-search-provider'
import {
  buildLocalOmnibarScopeSuggestions,
  buildTypedSearchFallback,
  indexSuggestionsByUrl,
  parseLocalOmnibarScopeInput,
} from '@renderer/features/navigation/lib/omnibar-suggestions'
import { createOmniboxBatchGate } from '@renderer/features/navigation/lib/omnibox-batch-gate'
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
  OmnibarOverlayScope,
  OmnibarOverlaySelectedSuggestion,
  OmnibarOverlaySelection,
  OmnibarSuggestionSessionState,
  OmnibarOverlaySuggestion,
} from '@shared/omnibar-overlay/contracts'
import {
  classifyNavigationInput,
  extractSearchTermsFromUrl,
  getBuiltInSearchProviderForSearchUrl,
  resolveProfileSearchProvider,
  type SearchProvider,
} from '@shared/navigation/intent'
import { isNewtabUrl, NEWTAB_URL, resolveInternalPageAlias } from '@shared/internal-pages/urls'
import type { PageZoomIndicatorState } from '@shared/page-zoom'
import type { SplitWithTabMenuCommand } from '@shared/split-with-tab/contracts'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { buildSplitWithTabMenuEntries } from '@renderer/features/tabs/lib/tab-hover-card-actions'
import {
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  getCachedFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'
import { useDragOrClick } from '@renderer/shared/hooks/use-drag-or-click'
import { useUnmountCallback } from '@renderer/shared/hooks/use-unmount-callback'
import { HatGlasses } from '@renderer/shared/icons/hat-glasses'
import {
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'
import { FIND_COMMAND_EVENT } from '@renderer/features/shell/lib/find-in-page-result'
import { isChatPageUrl } from '@shared/chat/chat-url'
import {
  clearAddressBarFocusIntent,
  consumeAddressBarFocusIntent,
  peekAddressBarFocusIntent,
  subscribeAddressBarFocusIntent,
} from '@renderer/features/navigation/lib/address-bar-focus-intent'
import { NativeOmnibarOwnership } from '@renderer/features/navigation/lib/native-omnibar-ownership'
import {
  getBrowserFocusIntent,
  isCurrentBrowserFocusIntent,
  requestBrowserFocus,
} from '@renderer/features/navigation/lib/browser-focus-intent'
import type { BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'

const OPEN_ACTIVE_SPLIT_MENU_EVENT = 'browser-shell:open-active-split-menu'
const FOCUS_ACTIVE_ADDRESS_BAR_EVENT = 'browser-shell:focus-active-address-bar'
const CANCEL_ACTIVE_ADDRESS_BAR_EVENT = 'browser-shell:cancel-active-address-bar'
// Chromium desktop exposes eight matches per result set.
const MAX_OMNIBAR_SUGGESTION_ROWS = 8
const NATIVE_OMNIBOX_RESULT_BATCH_SIZE = 12
const KEYWORD_SCOPE_PLACEHOLDER = 'Enter a word or two'
const ADDRESS_BAR_INACTIVE_HOVER_STYLE = {
  '--address-bar-hover-bg': 'var(--browser-chrome-hover-bg)',
  borderColor: 'transparent',
} as React.CSSProperties
const EMPTY_BROWSER_TABS: BrowserTab[] = []
const LOADING_BAR_START_PROGRESS = 0.06
const LOADING_BAR_MAX_LOADING_PROGRESS = 0.94
const LOADING_BAR_COMPLETE_HIDE_DELAY_MS = 180
const PAGE_ZOOM_INDICATOR_VISIBLE_MS = 650
const ADDRESS_BAR_ROLL_OFFSET_Y_PX = 24
const NATIVE_OMNIBAR_TOP_OVERLAP_PX = 14

function buildSplitMenuCommands(
  sourceTabId: number | null,
  visibleTabIds: readonly number[] | undefined,
): SplitWithTabMenuCommand[] {
  const splitTabIds = visibleTabIds && sourceTabId !== null && visibleTabIds.includes(sourceTabId)
    ? visibleTabIds
    : sourceTabId === null
      ? []
      : [sourceTabId]
  const sourceIndex = sourceTabId === null ? -1 : splitTabIds.indexOf(sourceTabId)
  const sourceIsSplit = splitTabIds.length > 1 && sourceIndex >= 0

  return [
    ...(sourceIsSplit
      ? [
          { action: 'move-tab-left', label: 'Move Left', enabled: sourceIndex > 0 } as const,
          {
            action: 'move-tab-right',
            label: 'Move Right',
            enabled: sourceIndex < splitTabIds.length - 1,
          } as const,
        ]
      : []),
    { action: 'new-tab', label: 'New Tab', separatorBefore: sourceIsSplit },
    { action: 'add-right-split', label: 'Add Right Split', separatorBefore: true },
    { action: 'add-left-split', label: 'Add Left Split' },
    ...(sourceIsSplit
      ? [{ action: 'separate-tab-from-split', label: 'Separate Tab from Split', separatorBefore: true } as const]
      : []),
  ]
}

function clampLoadingBarProgress(progress: number): number {
  if (!Number.isFinite(progress)) return LOADING_BAR_START_PROGRESS
  return Math.min(1, Math.max(0, progress))
}

type LoadingBarState = {
  visible: boolean
  progress: number
  completing: boolean
  runId: number
  lastIsLoading: boolean
  lastClampedLoadProgress: number
  lastNormalizedLoadProgress: number
}

function initialLoadingBarState(): LoadingBarState {
  return {
    visible: false,
    progress: 0,
    completing: false,
    runId: 0,
    lastIsLoading: false,
    lastClampedLoadProgress: 0,
    lastNormalizedLoadProgress: LOADING_BAR_START_PROGRESS,
  }
}

type OmniboxSuggestionResult = {
  requestId: string
  input?: string
  done?: boolean
  defaultIndex?: number | null
  defaultMatchChanged?: boolean
  resultSeq?: number
  selection?: OmniboxSessionSelection | null
  keywordSpaceTriggeringEnabled?: boolean
  suggestions: Array<{
    matchId: string
    nativeLineIndex?: number
    type: string
    provider?: string
    contents: string
    contentsPrefix?: string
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

function isExtensionOmniboxSuggestion(
  suggestion: Pick<OmnibarOverlaySuggestion, 'type' | 'provider'> | undefined,
): boolean {
  return suggestion?.provider === 'extension-omnibox' ||
    isExtensionKeywordSuggestion(suggestion?.type)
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

function formatTailSuggestionTitle(item: {
  contents?: string
  contentsPrefix?: string
  fillIntoEdit?: string
}): string {
  const contents = item.contents?.trim() || item.fillIntoEdit?.trim() || ''
  if (!contents) return ''
  if (contents.startsWith('...') || contents.startsWith('…')) return contents
  const hasOmittedPrefix = Boolean(item.contentsPrefix || item.fillIntoEdit)
  return hasOmittedPrefix ? `... ${contents}` : contents
}

function isTailSearchSuggestion(item: { type?: string }): boolean {
  return item.type === 'search-suggest-tail'
}

function shouldPreferTailSearchSuggestions(input: string): boolean {
  const trimmed = input.trim()
  return trimmed.length >= 8 && trimmed.includes(' ')
}

function selectVisibleNativeSuggestions<T extends { type?: string }>(
  suggestions: readonly T[],
  input: string,
): T[] {
  const filtered = suggestions.filter((item) => !isEntitySuggestion(item))
  if (filtered.length <= MAX_OMNIBAR_SUGGESTION_ROWS) return filtered
  if (!shouldPreferTailSearchSuggestions(input)) {
    return filtered.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
  }

  const [defaultSuggestion, ...remainingSuggestions] = filtered
  const tailSuggestions = remainingSuggestions.filter(isTailSearchSuggestion)
  if (tailSuggestions.length === 0) {
    return filtered.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
  }

  const visibleSuggestions: T[] = defaultSuggestion ? [defaultSuggestion] : []
  visibleSuggestions.push(
    ...tailSuggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS - visibleSuggestions.length),
  )
  if (visibleSuggestions.length < MAX_OMNIBAR_SUGGESTION_ROWS) {
    const selectedSuggestions = new Set(visibleSuggestions)
    visibleSuggestions.push(
      ...remainingSuggestions
        .filter((item) => !selectedSuggestions.has(item))
        .slice(0, MAX_OMNIBAR_SUGGESTION_ROWS - visibleSuggestions.length),
    )
  }

  return visibleSuggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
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

function isSearchSubmitSuggestion(
  suggestion: Pick<OmnibarOverlaySuggestion, 'type' | 'provider' | 'keywordMode' | 'keywordHint'> | undefined,
): boolean {
  if (!suggestion) return false
  if (suggestion.type === 'page-search') return true
  return Boolean(
    suggestion.type?.includes('search') &&
    !suggestion.keywordMode &&
    !suggestion.keywordHint &&
    !isExtensionOmniboxSuggestion(suggestion),
  )
}

function isLikelyStalePrefix(candidate: string | null | undefined, latestInput: string): boolean {
  const candidateKey = normalizeSearchSuggestionKey(candidate)
  const latestKey = normalizeSearchSuggestionKey(latestInput)
  return candidateKey.length > 0 &&
    latestKey.length > candidateKey.length &&
    latestKey.startsWith(candidateKey)
}

function shouldPreferLatestOmnibarInputForSearchSubmission(params: {
  submittedValue: string
  latestInput: string
  selectedSuggestion?: OmnibarOverlaySuggestion
}): boolean {
  const latestInput = params.latestInput.trim()
  if (!latestInput) return false
  if (params.selectedSuggestion && !isSearchSubmitSuggestion(params.selectedSuggestion)) {
    return false
  }

  const suggestion = params.selectedSuggestion
  const candidates = [
    params.submittedValue,
    extractSearchTermsFromUrl(params.submittedValue),
    suggestion?.fillIntoEdit,
    suggestion?.title,
    suggestion?.url,
    extractSearchTermsFromUrl(suggestion?.url),
  ]

  return candidates.some((candidate) => isLikelyStalePrefix(candidate, latestInput))
}

function waitForQueuedOmnibarInputEvents(): Promise<void> {
  const startedAtMs = window.performance.now()
  return new Promise((resolve) => {
    window.setTimeout(() => {
      recordBenchmarkDuration('addressBar.nativeOmnibar.waitForQueuedInputEvents', startedAtMs)
      resolve()
    }, 0)
  })
}

type OmniboxKeywordModeEntryMethod =
  | 'tab'
  | 'space-at-end'
  | 'space-in-middle'
  | 'question-mark'
  | 'selected-suggestion'

type NativeKeywordModeState = {
  entryMethod: OmniboxKeywordModeEntryMethod
  prefix: string
  label: string
}

function localKeywordModeLabel(prefix: string): string {
  return prefix === '@page' ? 'Search Page' : 'Search Tabs'
}

type OmniboxSuggestParams = {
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
}

type OmniboxSelectionPayload = {
  requestId: string
  matchId: string
  index: number
  disposition: 'current-tab' | 'switch-to-tab'
}

type OmniboxSessionSelection = {
  line: number
  actionIndex?: number
  state?: 'normal' | 'keyword' | 'action' | string
  matchId?: string
}

type OmniboxResultChangedEvent = {
  sessionId: string
  result: OmniboxSuggestionResult
}

type OmniboxSelectionChangedEvent = {
  sessionId: string
  selection: OmniboxSessionSelection
}

function keywordDebugString(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  return value.length > 120 ? `${value.slice(0, 117)}...` : value
}

function summarizeKeywordDebugMode(
  mode: NativeKeywordModeState | null | undefined,
): Record<string, unknown> | null {
  if (!mode) return null
  return {
    entryMethod: mode.entryMethod,
    prefix: mode.prefix,
    label: mode.label,
  }
}

function summarizeNativeSuggestionForKeywordDebug(
  item: OmniboxSuggestionResult['suggestions'][number],
  index: number,
): Record<string, unknown> {
  return {
    index,
    type: item.type,
    provider: item.provider,
    keyword: item.keyword,
    keywordMode: item.keywordMode,
    keywordHint: item.keywordHint,
    keywordPlaceholder: keywordDebugString(item.keywordPlaceholder),
    contents: keywordDebugString(item.contents),
    description: keywordDebugString(item.description),
    fillIntoEdit: keywordDebugString(item.fillIntoEdit),
    allowedToBeDefaultMatch: item.allowedToBeDefaultMatch,
    nativeLineIndex: item.nativeLineIndex,
    fromPrevious: item.fromPrevious,
  }
}

function summarizeOverlaySuggestionForKeywordDebug(
  suggestion: OmnibarOverlaySuggestion,
  index: number,
): Record<string, unknown> {
  return {
    index,
    id: suggestion.id,
    type: suggestion.type,
    provider: suggestion.provider,
    title: keywordDebugString(suggestion.title),
    subtitle: keywordDebugString(suggestion.subtitle),
    keyword: suggestion.keyword,
    keywordMode: suggestion.keywordMode,
    keywordHint: suggestion.keywordHint,
    keywordPlaceholder: keywordDebugString(suggestion.keywordPlaceholder),
    fillIntoEdit: keywordDebugString(suggestion.fillIntoEdit),
    allowedToBeDefaultMatch: suggestion.allowedToBeDefaultMatch,
    nativeLineIndex: suggestion.nativeLineIndex,
    fromPrevious: suggestion.fromPrevious,
  }
}

function summarizeSelectedSuggestionForKeywordDebug(
  suggestion: OmnibarOverlaySelectedSuggestion | null | undefined,
): Record<string, unknown> | null {
  if (!suggestion) return null
  return {
    id: suggestion.id,
    index: suggestion.index,
    type: suggestion.type,
    fillIntoEdit: keywordDebugString(suggestion.fillIntoEdit),
    nativeLineIndex: suggestion.nativeLineIndex,
    actionIndex: suggestion.actionIndex,
  }
}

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
  if (typeof suggestion.tabId === 'number') {
    const target = tabs.find((tab) => (
      (tab.tabId === suggestion.tabId || tab.browserTabId === suggestion.tabId) &&
      tab.tabId !== activeTabId &&
      tab.browserTabId !== activeTabId
    ))
    if (target) return target
  }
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
  return keywordModeForValue(value, suggestions)?.prefix ?? null
}

function keywordHintForValue(
  value: string,
  suggestions: readonly OmnibarOverlaySuggestion[],
): OmnibarOverlaySuggestion | null {
  if (!value) return null
  const candidates = suggestions.filter((suggestion) =>
    keywordHintMatchesValue(value, suggestion))
  const chosen = candidates.find(isExtensionOmniboxSuggestion) ?? candidates[0] ?? null
  if (value.endsWith(' ')) {
    logOmniboxKeywordDebug('address-bar.keyword-hint-candidates', 'matched cached keyword hints', {
      value,
      candidates: candidates.map((suggestion, index) =>
        summarizeOverlaySuggestionForKeywordDebug(suggestion, index)),
      chosen: chosen
        ? summarizeOverlaySuggestionForKeywordDebug(chosen, candidates.indexOf(chosen))
        : null,
    })
  }
  return chosen
}

function keywordHintMatchesValue(
  value: string,
  suggestion: OmnibarOverlaySuggestion,
): boolean {
  if (!suggestion.keywordHint) return false
  const normalizedValue = value.toLowerCase()
  const normalizedPrefix = value.trim().toLowerCase()
  const normalizedKeyword = suggestion.keyword?.trim().toLowerCase()
  if (!normalizedPrefix || !normalizedKeyword) return false
  if (`${normalizedKeyword} ` === normalizedValue) return true
  return suggestion.fillIntoEdit === value && normalizedKeyword === normalizedPrefix
}

function shouldProbeNativeSpaceKeywordMode(input: string): boolean {
  const trimmed = input.trim()
  return input.endsWith(' ') && trimmed.length > 0 && !trimmed.includes(' ')
}

function extensionOmniboxScopeLabelForSuggestion(
  suggestion: OmnibarOverlaySuggestion,
): string | null {
  if (!isExtensionOmniboxSuggestion(suggestion)) return null
  const subtitleHint = suggestion.subtitle?.match(/^Press Tab to search\s+(.+)$/i)?.[1]?.trim()
  if (subtitleHint) return subtitleHint
  const subtitle = suggestion.subtitle?.trim()
  const keyword = suggestion.keyword?.trim()
  if (subtitle && subtitle.toLowerCase() !== keyword?.toLowerCase()) {
    return subtitle
  }
  const placeholder = suggestion.keywordPlaceholder?.trim()
  if (placeholder && placeholder.toLowerCase() !== keyword?.toLowerCase()) {
    return placeholder
  }
  return null
}

function keywordScopeSubjectForSuggestion(
  suggestion: OmnibarOverlaySuggestion,
): string {
  const titleSearchTarget = suggestion.title
    .match(/^Search(?:\s+for(?:\s+.*?)?)?\s+on\s+(.+)$/i)?.[1]
    ?.trim()
  if (titleSearchTarget) {
    return titleSearchTarget.replace(/\s+Search$/i, '').trim() || titleSearchTarget
  }

  const builtInKeywordLabels: Record<string, string> = {
    '@bookmark': 'Bookmarks',
    '@bookmarks': 'Bookmarks',
    '@history': 'History',
    '@tabs': 'Tabs',
    '@page': 'Page',
    '@ask': 'Ask',
  }
  const keywordLabel = suggestion.keyword
    ? builtInKeywordLabels[suggestion.keyword.trim().toLowerCase()]
    : undefined
  const subtitleHint = suggestion.subtitle?.match(/^Press Tab to search\s+(.+)$/i)?.[1]
  const extensionLabel = isExtensionOmniboxSuggestion(suggestion) &&
    suggestion.subtitle &&
    suggestion.subtitle.trim().toLowerCase() !== suggestion.keyword?.trim().toLowerCase()
    ? (subtitleHint || suggestion.subtitle)
    : undefined
  const raw = (
    extensionLabel ||
    suggestion.keywordPlaceholder ||
    keywordLabel ||
    subtitleHint ||
    suggestion.keyword ||
    suggestion.title
  ).trim()
  const withoutAtPrefix = builtInKeywordLabels[raw.toLowerCase()] ?? raw.replace(/^@/, '')
  const withoutSearchPrefix = withoutAtPrefix.replace(/^Search\s+/i, '').trim()
  return withoutSearchPrefix.replace(/\s+Search$/i, '').trim() || withoutSearchPrefix
}

function keywordScopeLabelForSuggestion(
  suggestion: OmnibarOverlaySuggestion,
): string {
  const extensionLabel = extensionOmniboxScopeLabelForSuggestion(suggestion)
  if (extensionLabel) return extensionLabel
  const subject = keywordScopeSubjectForSuggestion(suggestion)
  return /^Search\s+/i.test(subject) ? subject : `Search ${subject}`
}

function keywordScopeSearchSubtitle(label: string): string {
  const subject = label.replace(/^Search\s+/i, '').trim()
  return `${subject || label} Search`
}

function keywordModeForValue(
  value: string,
  suggestions: readonly OmnibarOverlaySuggestion[],
): NativeKeywordModeState | null {
  const prefix = value.trim()
  const nativeKeywordModeSuggestion = shouldProbeNativeSpaceKeywordMode(value)
    ? keywordModeSuggestionForPrefix(suggestions, prefix)
    : null
  if (nativeKeywordModeSuggestion) {
    return {
      entryMethod: 'space-at-end',
      prefix,
      label: keywordScopeLabelForSuggestion(nativeKeywordModeSuggestion),
    }
  }
  const keywordHint = keywordHintForValue(value, suggestions)
  if (!keywordHint) return null
  return {
    entryMethod: 'tab',
    prefix,
    label: keywordScopeLabelForSuggestion(keywordHint),
  }
}

function omniboxCurrentPageUrl(rawUrl: string): string {
  if (!rawUrl || isBlankUrl(rawUrl) || isNewtabUrl(rawUrl) || isChatPageUrl(rawUrl)) {
    return ''
  }
  return rawUrl
}

function scopedQueryForInput(input: string, prefix: string): string {
  const normalizedPrefix = prefix.trim()
  if (!normalizedPrefix) return input
  if (input === normalizedPrefix) return ''
  const prefixWithSpace = `${normalizedPrefix} `
  if (input.startsWith(prefixWithSpace)) {
    return input.slice(prefixWithSpace.length)
  }
  return input.startsWith(normalizedPrefix)
    ? input.slice(normalizedPrefix.length).trimStart()
    : input
}

function overlayScopeForKeywordMode(
  keywordMode: NativeKeywordModeState | null,
): OmnibarOverlayScope | null {
  if (!keywordMode) return null
  return {
    keyword: keywordMode.prefix.trim(),
    label: keywordMode.label,
    placeholder: KEYWORD_SCOPE_PLACEHOLDER,
  }
}

function keywordModeStateKey(keywordMode: NativeKeywordModeState | null): string {
  if (!keywordMode) return ''
  return `${keywordMode.entryMethod}\u0000${keywordMode.prefix}\u0000${keywordMode.label}`
}

function keywordModeSuggestionMatchesPrefix(
  suggestion: OmnibarOverlaySuggestion,
  prefix: string,
): boolean {
  const normalizedPrefix = prefix.trim().toLowerCase()
  if (!normalizedPrefix || !suggestion.keywordMode) return false
  return suggestion.keyword?.trim().toLowerCase() === normalizedPrefix
}

function keywordModeSuggestionForPrefix(
  suggestions: readonly OmnibarOverlaySuggestion[],
  prefix: string,
): OmnibarOverlaySuggestion | null {
  const candidates = suggestions.filter((candidate) =>
    candidate.type !== 'keyword-scope-placeholder' &&
    keywordModeSuggestionMatchesPrefix(candidate, prefix))
  return candidates.find(isExtensionOmniboxSuggestion) ?? candidates[0] ?? null
}

function overlayPayloadSignature(
  suggestions: readonly OmnibarOverlaySuggestion[],
  scope: OmnibarOverlayScope | null,
  selection: OmnibarOverlaySelection | null,
  defaultIndex: number | null,
  defaultMatchChanged: boolean,
): string {
  return JSON.stringify({
    scope: scope
      ? {
          keyword: scope.keyword,
          label: scope.label,
          placeholder: scope.placeholder,
        }
      : null,
    suggestions: suggestions.map((suggestion) => ({
      id: suggestion.id,
      title: suggestion.title,
      subtitle: suggestion.subtitle,
      url: suggestion.url,
      tabId: suggestion.tabId,
      contentsPrefix: suggestion.contentsPrefix,
      type: suggestion.type,
      requestId: suggestion.requestId,
      nativeLineIndex: suggestion.nativeLineIndex,
      inlineAutocompletion: suggestion.inlineAutocompletion,
      affordance: suggestion.affordance,
      hasFavicon: Boolean(suggestion.faviconDataUri),
    })),
    selection: selection
      ? {
          line: selection.line,
          actionIndex: selection.actionIndex,
          state: selection.state,
          matchId: selection.matchId,
        }
      : null,
    defaultIndex,
    defaultMatchChanged,
  })
}

function overlaySelectionState(
  state: OmniboxSessionSelection['state'],
): OmnibarOverlaySelection['state'] {
  if (state === 'keyword' || state === 'action') return state
  return 'normal'
}

function overlaySelectionFromSessionResult(
  selection: OmniboxSessionSelection | null | undefined,
  suggestions: readonly OmnibarOverlaySuggestion[],
): OmnibarOverlaySelection | null {
  if (!selection || !Number.isInteger(selection.line) || selection.line < 0) {
    return null
  }
  const selectedSuggestion = suggestions.find((suggestion) =>
    suggestion.nativeLineIndex === selection.line ||
    suggestion.id === selection.matchId,
  ) ?? suggestions[selection.line]
  return {
    line: selection.line,
    actionIndex: selection.actionIndex,
    state: overlaySelectionState(selection.state),
    matchId: selection.matchId || selectedSuggestion?.id,
  }
}

function defaultIndexFromSessionResult(
  defaultIndex: number | null | undefined,
): number | null {
  return typeof defaultIndex === 'number' &&
    Number.isInteger(defaultIndex) &&
    defaultIndex >= 0
    ? defaultIndex
    : null
}

function applyKeywordScopePrimer(
  suggestions: OmnibarOverlaySuggestion[],
  promptId: string,
  input: string,
  keywordMode: NativeKeywordModeState | null,
): OmnibarOverlaySuggestion[] {
  if (!keywordMode) return suggestions
  const scopedQuery = scopedQueryForInput(input, keywordMode.prefix).trim()
  if (scopedQuery.length > 0) return suggestions
  const primer: OmnibarOverlaySuggestion = {
    id: `${promptId}:keyword-scope-primer:${keywordMode.prefix}`,
    title: '<Type search term>',
    subtitle: keywordScopeSearchSubtitle(keywordMode.label),
    url: '',
    fillIntoEdit: '',
    type: 'keyword-scope-placeholder',
    keyword: keywordMode.prefix,
    keywordMode: true,
    keywordPlaceholder: keywordMode.label,
    allowedToBeDefaultMatch: false,
  }
  return [
    primer,
    ...suggestions.filter((suggestion) => suggestion.type !== primer.type),
  ].slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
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
// The next native surface should mirror Chromium's controller lifecycle more
// directly:
//
//   - `startSession({currentUrl, maxResults}) -> {sessionId}`
//   - `updateSessionInput(sessionId, input, {focusType, currentUrl, ...})`
//   - `onResultChanged(({sessionId, result}) => ...)` for every
//     `AutocompleteController::OnResultChanged` batch
//   - `stopSession(sessionId, clearResult)` / `closeSession(sessionId)`
//   - selection/open/delete/action helpers against the active native session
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
// the overlay synchronously on every input event for the legacy `suggest()`
// path, and works around (2) by dropping `suggest()` resolutions whose query
// no longer matches what the user is currently looking at (see
// `latestQueryRef`). When the platform exposes the streaming session API
// above, Chromium owns the default match and renderer does not synthesize a
// defaultable typed-search row.
type OmniboxCapableWebContents = WebContentsHandle & {
  omnibox?: {
    startZeroSuggestPrefetch?: (params?: { currentUrl?: string }) => void
    getFaviconForPageUrl?: (
      pageUrl: string,
      size?: number,
    ) => Promise<{ faviconUrl?: string | null; pngData?: Uint8Array | null } | null>
    startSession?: (params?: {
      currentUrl?: string
      maxResults?: number
    }) => Promise<{ sessionId: string }>
    updateSessionInput?: (
      sessionId: string,
      input: string,
      options?: Omit<OmniboxSuggestParams, 'input'>,
    ) => Promise<void> | void
    stopSession?: (sessionId: string, clearResult?: boolean) => Promise<void> | void
    closeSession?: (sessionId: string) => Promise<void> | void
    onResultChanged?: (callback: (event: OmniboxResultChangedEvent) => void) => () => void
    onSelectionChanged?: (callback: (event: OmniboxSelectionChangedEvent) => void) => () => void
    setSelection?: (
      sessionId: string,
      selection: OmniboxSessionSelection,
    ) => Promise<void> | void
    activateKeyword?: (
      sessionId: string,
      selection: OmniboxSessionSelection,
    ) => Promise<boolean> | boolean
    suggest: (params: OmniboxSuggestParams) => Promise<OmniboxSuggestionResult>
    stopSuggest?: (requestId: string) => void
    recordSelection?: (selection: OmniboxSelectionPayload) => Promise<void>
    openSelection?: (selection: OmniboxSelectionPayload) => Promise<{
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
  variant?: 'browser' | 'page-popup'
  pendingPermission: PendingPermissionPrompt | null
  privateBrowsing?: boolean
  registerPermissionAnchor?: (rect: DOMRect | null) => void
  siteMenuOpen: boolean
  onClick: () => void
}
const SiteMenuTriggerButton = React.forwardRef<HTMLButtonElement, SiteMenuTriggerButtonProps>(
  function SiteMenuTriggerButton(
    {
      variant = 'browser',
      pendingPermission,
      privateBrowsing = false,
      registerPermissionAnchor,
      siteMenuOpen,
      onClick,
    },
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

    const baseAriaLabel = pendingPermission
      ? `${pendingPermission.kind} permission requested for ${pendingPermission.host}`
      : 'Site settings'
    const ariaLabel = privateBrowsing ? `${baseAriaLabel} (private browsing)` : baseAriaLabel

    return (
      <Tooltip title={ariaLabel}>
        <button
          ref={setRefs}
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="menu"
          aria-expanded={siteMenuOpen}
          className={`relative flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-transparent text-[var(--theme-fg-muted)] transition-colors hover:bg-[var(--browser-chrome-hover-bg)] hover:text-[var(--theme-fg-primary)] ${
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
          {variant === 'page-popup' ? (
            <Info className="size-[16px]" strokeWidth={2.1} />
          ) : (
            <SiteSettingsIcon className="size-[16px]" />
          )}
          {privateBrowsing ? (
            <span className="browser-private-site-badge" aria-hidden="true">
              <HatGlasses size={9} strokeWidth={2.1} />
            </span>
          ) : null}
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
  loadProgress?: number
  pageZoomIndicator?: PageZoomIndicatorState | null
  onSubmit: (value: string) => void
  webContents?: WebContentsHandle | null
  getContentViewElement?: () => ContentViewElement | null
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
  getTabs?: () => readonly BrowserTab[]
  activeTabId?: number | null
  splitMenuSourceTabId?: number | null
  splitMenuExcludedTabIds?: readonly number[]
  onPopoverPreviewTab?: (tabId: number | null) => void
  onSwitchToTab?: (tabId: number) => Promise<void> | void
  onSplitWithTab?: (tabId: number) => Promise<void> | void
  onSplitWithNewTab?: () => Promise<void> | void
  onMoveSplitLeft?: (tabId?: number | null) => Promise<void> | void
  onMoveSplitRight?: (tabId?: number | null) => Promise<void> | void
  onAddLeftSplit?: (tabId?: number | null) => Promise<void> | void
  onAddRightSplit?: (tabId?: number | null) => Promise<void> | void
  onSeparateSplitTab?: (tabId?: number | null) => Promise<void> | void
  chromeVariant?: 'browser' | 'page-popup'
  alwaysShowSiteInfo?: boolean
  showInstallAction?: boolean
  showBookmarkAction?: boolean
  showSplitAction?: boolean
  shortcutsEnabled?: boolean
}

type AddressBarRenderCauseInputs = Record<string, unknown>

function useAddressBarRenderCauseDiagnostics(inputs: AddressBarRenderCauseInputs): void {
  const previousInputsRef = useRef<AddressBarRenderCauseInputs | null>(null)
  if (window.browserShell?.isTestBridgeEnabled !== true) {
    previousInputsRef.current = inputs
    return
  }
  const previousInputs = previousInputsRef.current

  if (previousInputs === null) {
    recordBenchmarkEvent('addressBar.render.cause.initial')
  } else {
    let changed = false
    for (const [key, value] of Object.entries(inputs)) {
      if (previousInputs[key] === value) continue
      changed = true
      recordBenchmarkEvent(`addressBar.render.cause.${key}`)
    }
    if (!changed) {
      recordBenchmarkEvent('addressBar.render.cause.noTrackedInput')
    }
  }

  previousInputsRef.current = inputs
}

function AddressBar({
  url,
  displayTitle = null,
  displaySubtitle = null,
  displayPathLabel = null,
  displayPathLabelTrailingSlash = false,
  isLoading,
  loadProgress = isLoading ? LOADING_BAR_START_PROGRESS : 1,
  pageZoomIndicator = null,
  onSubmit,
  webContents,
  getContentViewElement,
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
  tabs = EMPTY_BROWSER_TABS,
  getTabs,
  activeTabId = null,
  splitMenuSourceTabId,
  splitMenuExcludedTabIds,
  onPopoverPreviewTab,
  onSwitchToTab,
  onSplitWithTab,
  onSplitWithNewTab,
  onMoveSplitLeft,
  onMoveSplitRight,
  onAddLeftSplit,
  onAddRightSplit,
  onSeparateSplitTab,
  chromeVariant = 'browser',
  alwaysShowSiteInfo = false,
  showInstallAction = true,
  showBookmarkAction = true,
  showSplitAction = true,
  shortcutsEnabled = true,
}: AddressBarProps) {
  const isPagePopupChrome = chromeVariant === 'page-popup'
  const [isHovered, setIsHovered] = useState(false)
  const [loadingBarState, setLoadingBarState] = useState<LoadingBarState>(initialLoadingBarState)
  const [visibleZoomIndicator, setVisibleZoomIndicator] = useState<PageZoomIndicatorState | null>(null)
  const [siteMenuOpen, setSiteMenuOpen] = useState(false)
  const [splitMenuOpen, setSplitMenuOpen] = useState(false)
  const [bookmarkPopoverActive, setBookmarkPopoverActive] = useState(false)
  const siteMenuButtonRef = useRef<HTMLButtonElement>(null)
  const splitMenuButtonRef = useRef<HTMLButtonElement>(null)
  const pwaInstallAvailable = showInstallAction && Boolean(pwaInstall?.available)
  const bookmarkAvailable = showBookmarkAction && Boolean(bookmark)
  const splitActionAvailable = showSplitAction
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
  const privateBrowsing = currentProfile?.offTheRecord === true
  const rightPaddingClass = pendingPermission
    ? isPagePopupChrome
      ? 'pl-3.5 pr-3'
      : 'pl-3.5 pr-41'
    : isPagePopupChrome
      ? 'pl-3.5 pr-3'
      : pwaInstallAvailable
        ? 'pl-3.5 pr-34'
        : bookmarkAvailable || splitActionAvailable
          ? 'pl-3.5 pr-28'
          : alwaysShowSiteInfo
            ? 'pl-3.5 pr-10'
            : 'pl-3.5 pr-28'
  const profileSearchProvider = useMemo(
    () => resolveProfileSearchProvider(currentProfile as { searchProvider?: Partial<SearchProvider> | null } | null),
    [currentProfile],
  )
  const searchProvider = useNativeSearchProvider(webContents, profileSearchProvider)
  const addressBarRootRef = useRef<HTMLDivElement>(null)
  const nativeOmnibarOpenRef = useRef(false)
  const nativeOmnibarPromptRef = useRef<string | null>(null)
  const suspendedContentViewRef = useRef<{
    element: ContentViewElement
    webContentsId: number | null
  } | null>(null)
  const nativeOmnibarOwnershipRef = useRef(new NativeOmnibarOwnership<WebContentsHandle>())
  const nativeOmnibarFocusIntentRef = useRef<BrowserFocusIntent | null>(null)
  const nativeOmnibarInputUnsubscribeRef = useRef<(() => void) | null>(null)
  const nativeOmnibarResultUnsubscribeRef = useRef<(() => void) | null>(null)
  const nativeOmniboxSessionIdRef = useRef<string | null>(null)
  const nativeOmniboxSessionStartingPromptRef = useRef<string | null>(null)
  const nativeSuggestionsRef = useRef<OmnibarOverlaySuggestion[]>([])
  const nativeSuggestionByUrlRef = useRef(new Map<string, OmnibarOverlaySuggestion>())
  const nativeOmniboxSelectionRef = useRef<OmnibarOverlaySelection | null>(null)
  const nativeOmniboxDefaultIndexRef = useRef<number | null>(null)
  const lastNativeOverlayPayloadSignatureRef = useRef('')
  const lastSearchDescriptionRef = useRef('Google Search')
  const suggestDebounceRef = useRef<number | null>(null)
  const clampedLoadProgress = clampLoadingBarProgress(loadProgress)
  const normalizedLoadProgress = Math.min(
    LOADING_BAR_MAX_LOADING_PROGRESS,
    Math.max(LOADING_BAR_START_PROGRESS, clampedLoadProgress),
  )

  if (
    loadingBarState.lastIsLoading !== isLoading ||
    loadingBarState.lastClampedLoadProgress !== clampedLoadProgress ||
    loadingBarState.lastNormalizedLoadProgress !== normalizedLoadProgress
  ) {
    const nextLoadingBarState: LoadingBarState = {
      ...loadingBarState,
      lastIsLoading: isLoading,
      lastClampedLoadProgress: clampedLoadProgress,
      lastNormalizedLoadProgress: normalizedLoadProgress,
    }
    if (isLoading) {
      const shouldStartNewRun = !loadingBarState.visible || loadingBarState.completing
      nextLoadingBarState.visible = true
      nextLoadingBarState.runId = shouldStartNewRun
        ? loadingBarState.runId + 1
        : loadingBarState.runId
      nextLoadingBarState.progress = shouldStartNewRun
        ? normalizedLoadProgress
        : Math.max(loadingBarState.progress, normalizedLoadProgress)
      nextLoadingBarState.completing = false
    } else {
      const shouldComplete = loadingBarState.progress > 0 && clampedLoadProgress > 0
      nextLoadingBarState.visible = shouldComplete
      nextLoadingBarState.progress = shouldComplete ? 1 : loadingBarState.progress
      nextLoadingBarState.completing = shouldComplete
    }
    setLoadingBarState(nextLoadingBarState)
  }

  useEffect(() => {
    if (isLoading || !loadingBarState.visible || !loadingBarState.completing) return undefined
    const hideTimer = window.setTimeout(() => {
      setLoadingBarState((current) => {
        if (!current.completing) return current
        return {
          ...current,
          visible: false,
          completing: false,
        }
      })
    }, LOADING_BAR_COMPLETE_HIDE_DELAY_MS)

    return () => window.clearTimeout(hideTimer)
  }, [isLoading, loadingBarState.completing, loadingBarState.visible])

  useEffect(() => {
    if (!pageZoomIndicator) return undefined
    setVisibleZoomIndicator(pageZoomIndicator)
    const hideTimer = window.setTimeout(() => {
      setVisibleZoomIndicator((current) => {
        if (current?.sequence !== pageZoomIndicator.sequence) return current
        return null
      })
    }, PAGE_ZOOM_INDICATOR_VISIBLE_MS)

    return () => window.clearTimeout(hideTimer)
  }, [pageZoomIndicator])

  const activeSuggestRequestRef = useRef<string | null>(null)
  const latestOmnibarInputRef = useRef('')
  const latestOmnibarInputVersionRef = useRef(0)
  const keywordSpaceTriggeringEnabledRef = useRef(true)
  const nativeKeywordModeRef = useRef<NativeKeywordModeState | null>(null)
  // Tracks the most recent (trimmed) query the user has typed into the
  // overlay. Used to drop stale `omnibox.suggest` responses whose `input`
  // no longer matches what the user is currently looking at — without it,
  // a slow in-flight suggest from a previous keystroke would overwrite
  // the fresh typed-search fallback with an older (shorter) first-row
  // title before the new debounced request lands. See the doc block on
  // `OmniboxCapableWebContents` above for why this workaround is needed.
  const latestQueryRef = useRef<string>('')
  const omniboxBatchGateRef = useRef(createOmniboxBatchGate())
  const readTabs = useCallback(
    () => getTabs?.() ?? tabs,
    [getTabs, tabs],
  )

  const storeNativeSuggestions = useCallback((suggestions: OmnibarOverlaySuggestion[]) => {
    nativeSuggestionsRef.current = suggestions
    nativeSuggestionByUrlRef.current = indexSuggestionsByUrl(suggestions)
  }, [])

  const refreshNativeKeywordModeLabelFromSuggestions = useCallback((
    suggestions: readonly OmnibarOverlaySuggestion[],
  ): boolean => {
    const keywordMode = nativeKeywordModeRef.current
    if (!keywordMode) return false
    const suggestion = keywordModeSuggestionForPrefix(suggestions, keywordMode.prefix)
    if (!suggestion) return false
    const label = keywordScopeLabelForSuggestion(suggestion)
    if (!label || label === keywordMode.label) return false
    nativeKeywordModeRef.current = {
      ...keywordMode,
      label,
    }
    return true
  }, [])

  const adoptNativeKeywordModeFromSuggestions = useCallback((
    input: string,
    suggestions: readonly OmnibarOverlaySuggestion[],
  ): boolean => {
    const prefix = input.trim()
    const activeKeywordMode = nativeKeywordModeRef.current
    const activePrefix = activeKeywordMode?.prefix.trim().toLowerCase()
    const normalizedPrefix = prefix.toLowerCase()
    const canAdoptSpaceKeyword =
      keywordSpaceTriggeringEnabledRef.current &&
      shouldProbeNativeSpaceKeywordMode(input)
    const shouldLog = canAdoptSpaceKeyword || Boolean(activeKeywordMode)
    if (!canAdoptSpaceKeyword && activePrefix !== normalizedPrefix) {
      if (shouldLog) {
        logOmniboxKeywordDebug('address-bar.keyword-adopt', 'skipped native keyword adoption', {
          input,
          prefix,
          activeKeywordMode: summarizeKeywordDebugMode(activeKeywordMode),
          keywordSpaceTriggeringEnabled: keywordSpaceTriggeringEnabledRef.current,
          reason: 'input is neither a space keyword probe nor active keyword prefix',
        })
      }
      return false
    }
    const suggestion = keywordModeSuggestionForPrefix(suggestions, prefix)
    if (!suggestion) {
      if (shouldLog) {
        logOmniboxKeywordDebug('address-bar.keyword-adopt', 'no native keyword-mode suggestion for prefix', {
          input,
          prefix,
          activeKeywordMode: summarizeKeywordDebugMode(activeKeywordMode),
          keywordSpaceTriggeringEnabled: keywordSpaceTriggeringEnabledRef.current,
          suggestions: suggestions.map((candidate, index) =>
            summarizeOverlaySuggestionForKeywordDebug(candidate, index)),
        })
      }
      return false
    }
    const entryMethod =
      activeKeywordMode && activePrefix === normalizedPrefix
        ? activeKeywordMode.entryMethod
        : 'space-at-end'
    const nextKeywordMode: NativeKeywordModeState = {
      entryMethod,
      prefix,
      label: keywordScopeLabelForSuggestion(suggestion),
    }
    if (keywordModeStateKey(activeKeywordMode) === keywordModeStateKey(nextKeywordMode)) {
      if (shouldLog) {
        logOmniboxKeywordDebug('address-bar.keyword-adopt', 'native keyword mode already current', {
          input,
          prefix,
          activeKeywordMode: summarizeKeywordDebugMode(activeKeywordMode),
          suggestion: summarizeOverlaySuggestionForKeywordDebug(suggestion, suggestions.indexOf(suggestion)),
        })
      }
      return false
    }
    nativeKeywordModeRef.current = nextKeywordMode
    logOmniboxKeywordDebug('address-bar.keyword-adopt', 'adopted native keyword mode from suggestions', {
      input,
      prefix,
      previousKeywordMode: summarizeKeywordDebugMode(activeKeywordMode),
      nextKeywordMode: summarizeKeywordDebugMode(nextKeywordMode),
      suggestion: summarizeOverlaySuggestionForKeywordDebug(suggestion, suggestions.indexOf(suggestion)),
    })
    return true
  }, [])

  const syncNativeKeywordModeFromSuggestions = useCallback((
    input: string,
    promptId: string,
    suggestions: OmnibarOverlaySuggestion[],
  ): OmnibarOverlaySuggestion[] => {
    const beforeKeywordMode = nativeKeywordModeRef.current
    const adopted = adoptNativeKeywordModeFromSuggestions(input, suggestions)
    const refreshed = refreshNativeKeywordModeLabelFromSuggestions(suggestions)
    if (!adopted && !refreshed) return suggestions
    const nextSuggestions = applyKeywordScopePrimer(
      suggestions,
      promptId,
      input,
      nativeKeywordModeRef.current,
    )
    logOmniboxKeywordDebug('address-bar.keyword-sync', 'rebuilt suggestions after keyword mode sync', {
      promptId,
      input,
      adopted,
      refreshed,
      beforeKeywordMode: summarizeKeywordDebugMode(beforeKeywordMode),
      afterKeywordMode: summarizeKeywordDebugMode(nativeKeywordModeRef.current),
      beforeRows: suggestions.map((suggestion, index) =>
        summarizeOverlaySuggestionForKeywordDebug(suggestion, index)),
      afterRows: nextSuggestions.map((suggestion, index) =>
        summarizeOverlaySuggestionForKeywordDebug(suggestion, index)),
    })
    return nextSuggestions
  }, [
    adoptNativeKeywordModeFromSuggestions,
    refreshNativeKeywordModeLabelFromSuggestions,
  ])

  const updateNativeOmnibarOverlay = useCallback((
    promptId: string,
    suggestions: OmnibarOverlaySuggestion[],
    metadata: {
      selection?: OmnibarOverlaySelection | null
      defaultIndex?: number | null
      defaultMatchChanged?: boolean
      resultSeq?: number
      sessionId?: string
      done?: boolean
    } = {},
  ): Promise<boolean> => {
    if ('selection' in metadata) {
      nativeOmniboxSelectionRef.current = metadata.selection ?? null
    }
    if ('defaultIndex' in metadata) {
      nativeOmniboxDefaultIndexRef.current = metadata.defaultIndex ?? null
    }
    const scope = overlayScopeForKeywordMode(nativeKeywordModeRef.current)
    const selection = nativeOmniboxSelectionRef.current
    const defaultIndex = nativeOmniboxDefaultIndexRef.current
    const defaultMatchChanged = metadata.defaultMatchChanged !== false
    const signature = overlayPayloadSignature(
      suggestions,
      scope,
      selection,
      defaultIndex,
      defaultMatchChanged,
    )
    if (lastNativeOverlayPayloadSignatureRef.current === signature) {
      recordBenchmarkEvent('addressBar.nativeOmnibar.updateOverlay.skipped', {
        promptId,
        reason: 'same-signature',
        suggestionsCount: suggestions.length,
      })
      return Promise.resolve(true)
    }
    const updateStartedAtMs = window.performance.now()
    recordBenchmarkEvent('addressBar.nativeOmnibar.updateOverlay.start', {
      promptId,
      suggestionsCount: suggestions.length,
    })
    return window.browserShell.updateOmnibarOverlay({
      promptId,
      suggestions,
      scope,
      selection,
      defaultIndex,
      defaultMatchChanged,
      resultSeq: metadata.resultSeq,
      sessionId: metadata.sessionId,
      done: metadata.done,
    }).then((updated) => {
      recordBenchmarkDuration('addressBar.nativeOmnibar.updateOverlay.result', updateStartedAtMs, {
        promptId,
        suggestionsCount: suggestions.length,
        updated,
      })
      if (updated) {
        lastNativeOverlayPayloadSignatureRef.current = signature
      }
      return updated
    }, (error: unknown) => {
      recordBenchmarkDuration('addressBar.nativeOmnibar.updateOverlay.failed', updateStartedAtMs, {
        error: error instanceof Error ? error.message : String(error),
        promptId,
        suggestionsCount: suggestions.length,
      })
      throw error
    })
  }, [])

  const buildLocalScopedSuggestions = useCallback((
    promptId: string,
    input: string,
  ): OmnibarOverlaySuggestion[] | null => {
    const localSuggestions = buildLocalOmnibarScopeSuggestions({
      promptId,
      input,
      activePrefix: nativeKeywordModeRef.current?.prefix,
      tabs: readTabs(),
      activeTabId,
      maxResults: MAX_OMNIBAR_SUGGESTION_ROWS,
    })
    if (localSuggestions === null) return null
    return applyKeywordScopePrimer(
      localSuggestions,
      promptId,
      input,
      nativeKeywordModeRef.current,
    )
  }, [activeTabId, readTabs])

  const addressBarDisplayValue = useMemo(() => {
    const title = displayTitle?.trim()
    if (!title) return ''
    const subtitle = displaySubtitle?.trim()
    return subtitle ? `${title} / ${subtitle}` : title
  }, [displaySubtitle, displayTitle])

  useEffect(() => {
    lastSearchDescriptionRef.current = `${searchProvider.name} Search`
  }, [searchProvider.name])

  const clearNativeSuggestState = useCallback((
    ownerWebContents: WebContentsHandle | null | undefined = webContents,
  ) => {
    omniboxBatchGateRef.current.reset()
    if (suggestDebounceRef.current !== null) {
      window.clearTimeout(suggestDebounceRef.current)
      suggestDebounceRef.current = null
    }
    nativeOmnibarResultUnsubscribeRef.current?.()
    nativeOmnibarResultUnsubscribeRef.current = null
    nativeOmniboxSessionStartingPromptRef.current = null
    const omnibox = (ownerWebContents as OmniboxCapableWebContents | null)?.omnibox
    const sessionId = nativeOmniboxSessionIdRef.current
    if (sessionId) {
      nativeOmniboxSessionIdRef.current = null
      try {
        void Promise.resolve(omnibox?.stopSession?.(sessionId, true)).catch((error) => {
          console.warn('[address-bar] native omnibox session stop failed', error)
        })
        void Promise.resolve(omnibox?.closeSession?.(sessionId)).catch((error) => {
          console.warn('[address-bar] native omnibox session close failed', error)
        })
      } catch (error) {
        console.warn('[address-bar] native omnibox session cleanup failed', error)
      }
    }
    if (activeSuggestRequestRef.current) {
      omnibox?.stopSuggest?.(activeSuggestRequestRef.current)
      activeSuggestRequestRef.current = null
    }
  }, [webContents])

  const suspendPageForNativeOmnibar = useCallback(() => {
    const element = getContentViewElement?.() ?? null
    recordFocusDebug('omnibar.suspend', {
      activeTabId, intent: nativeOmnibarFocusIntentRef.current, hasElement: Boolean(element),
      boundWebContentsId: element?.getBoundWebContentsId?.() ?? null,
    })
    if (!element) {
      suspendedContentViewRef.current = null
      return
    }
    const ownerWebContentsId = webContents?.id ?? activeTabId
    const boundWebContentsId = element.getBoundWebContentsId?.() ?? ownerWebContentsId ?? null
    if (
      ownerWebContentsId !== null &&
      ownerWebContentsId !== undefined &&
      boundWebContentsId !== null &&
      boundWebContentsId !== ownerWebContentsId
    ) {
      suspendedContentViewRef.current = null
      return
    }
    suspendedContentViewRef.current = {
      element,
      webContentsId: boundWebContentsId,
    }
    element.blur()
    recordFocusDebug('omnibar.suspended', { webContentsId: boundWebContentsId })
    recordBenchmarkEvent('addressBar.nativeOmnibar.pageFocusSuspended', {
      webContentsId: boundWebContentsId,
    })
  }, [activeTabId, getContentViewElement, webContents?.id])

  const restorePageAfterNativeOmnibar = useCallback((
    ownerWebContentsId: number | null,
    focusIntent: BrowserFocusIntent | null,
  ) => {
    recordFocusDebug('omnibar.restore-request', {
      ownerWebContentsId, intent: focusIntent, currentIntent: getBrowserFocusIntent(),
      suspendedWebContentsId: suspendedContentViewRef.current?.webContentsId ?? null,
    })
    if (!focusIntent || !isCurrentBrowserFocusIntent(focusIntent)) return
    const suspended = suspendedContentViewRef.current
    suspendedContentViewRef.current = null
    const restoration = requestBrowserFocus(ownerWebContentsId, 'page')
    if (!suspended) return

    window.setTimeout(() => {
      recordFocusDebug('omnibar.restore-timer', {
        ownerWebContentsId, intent: restoration, currentIntent: getBrowserFocusIntent(),
        omnibarOpen: nativeOmnibarOpenRef.current,
      })
      if (nativeOmnibarOpenRef.current || !isCurrentBrowserFocusIntent(restoration)) return
      const currentElement = getContentViewElement?.() ?? null
      if (currentElement !== suspended.element || !currentElement.isConnected) return
      const currentWebContentsId = currentElement.getBoundWebContentsId?.() ?? null
      if (
        ownerWebContentsId !== null &&
        currentWebContentsId !== null &&
        currentWebContentsId !== ownerWebContentsId
      ) {
        return
      }
      const focusedGuest = currentElement.focusGuest?.() === true
      if (!focusedGuest) {
        currentElement.focus()
      }
      recordFocusDebug('omnibar.restore-after', { intent: restoration, ownerWebContentsId, currentWebContentsId, focusedGuest })
      recordBenchmarkEvent('addressBar.nativeOmnibar.pageFocusRestored', {
        webContentsId: currentWebContentsId ?? suspended.webContentsId,
      })
    }, 0)
  }, [getContentViewElement])

  const retargetOpenBlankNewtabOmnibar = useCallback((reason: string): boolean => {
    const promptId = nativeOmnibarPromptRef.current
    if (!nativeOmnibarOpenRef.current || !promptId) return false
    if (!isBlankUrl(url) && !isNewtabUrl(url)) return false
    if (latestOmnibarInputRef.current.trim().length !== 0) return false

    clearNativeSuggestState()
    latestQueryRef.current = ''
    latestOmnibarInputRef.current = ''
    nativeKeywordModeRef.current = null
    nativeOmniboxSelectionRef.current = null
    nativeOmniboxDefaultIndexRef.current = null
    lastNativeOverlayPayloadSignatureRef.current = ''
    latestOmnibarInputVersionRef.current += 1
    storeNativeSuggestions([])
    void updateNativeOmnibarOverlay(promptId, [], {
      selection: null,
      defaultIndex: null,
    }).catch((error) => {
      console.warn('[address-bar] native omnibar retarget failed', { reason, error })
    })
    return true
  }, [clearNativeSuggestState, storeNativeSuggestions, updateNativeOmnibarOverlay, url])

  const hideNativeOmnibar = useCallback((reason: string) => {
    const promptId = nativeOmnibarPromptRef.current
    const owner = nativeOmnibarOwnershipRef.current.current()
    clearNativeSuggestState(owner?.webContents)
    nativeOmnibarInputUnsubscribeRef.current?.()
    nativeOmnibarInputUnsubscribeRef.current = null

    if (!nativeOmnibarOpenRef.current || !promptId) {
      return
    }

    const focusIntent = nativeOmnibarFocusIntentRef.current
    recordFocusDebug('omnibar.hide', { reason, promptId, intent: focusIntent, ownerTabId: owner?.webContentsId ?? null })
    nativeOmnibarOpenRef.current = false
    nativeOmnibarPromptRef.current = null
    nativeOmnibarOwnershipRef.current.clear()
    storeNativeSuggestions([])
    latestQueryRef.current = ''
    latestOmnibarInputRef.current = ''
    nativeKeywordModeRef.current = null
    nativeOmniboxSelectionRef.current = null
    nativeOmniboxDefaultIndexRef.current = null
    lastNativeOverlayPayloadSignatureRef.current = ''
    latestOmnibarInputVersionRef.current += 1
    inputRef.current?.blur()

    const ownerWebContentsId = owner?.webContentsId ?? null
    void window.browserShell.hideOmnibarOverlay({ promptId })
      .then(() => {
        recordFocusDebug('omnibar.hide-completed', { reason, promptId, intent: focusIntent, currentIntent: getBrowserFocusIntent() })
        if (reason !== 'unmount' && reason !== 'active-tab-change' && reason !== 'owner-changed') {
          restorePageAfterNativeOmnibar(ownerWebContentsId, focusIntent)
        }
      })
      .catch((error) => {
        console.warn('[address-bar] native omnibar hide failed', { reason, error })
      })
  }, [clearNativeSuggestState, restorePageAfterNativeOmnibar, storeNativeSuggestions])

  useUnmountCallback(() => {
    hideNativeOmnibar('unmount')
  })

  useEffect(() => {
    const handleCancelActiveAddressBar = (event: Event) => {
      clearAddressBarFocusIntent()
      // Every address bar instance hears this event; only the one that owns
      // an open native omnibar session may clear suggest state and hide it.
      if (!nativeOmnibarOpenRef.current || !nativeOmnibarPromptRef.current) return
      const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason ??
        'external-cancel'
      hideNativeOmnibar(reason)
    }
    window.addEventListener(CANCEL_ACTIVE_ADDRESS_BAR_EVENT, handleCancelActiveAddressBar)
    return () => {
      window.removeEventListener(CANCEL_ACTIVE_ADDRESS_BAR_EVENT, handleCancelActiveAddressBar)
    }
  }, [hideNativeOmnibar])

  useEffect(() => {
    const owner = nativeOmnibarOwnershipRef.current.current()
    if (!owner) return
    if (nativeOmnibarOwnershipRef.current.matchesTarget(
      activeTabId,
      webContents?.id ?? null,
    )) return
    hideNativeOmnibar('active-tab-change')
  }, [activeTabId, hideNativeOmnibar, webContents?.id])

  useEffect(() => {
    const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    if (!omnibox?.startZeroSuggestPrefetch || !url || url === 'about:blank') {
      return
    }
    omnibox.startZeroSuggestPrefetch({ currentUrl: omniboxCurrentPageUrl(url) })
  }, [url, webContents])

  const segments = useMemo(() => parseUrlSegments(url), [url])
  const buildNativeSuggestParams = useCallback((
    input: string,
    options: {
      focusType?: 'typed' | 'zero-suggest'
      preventInlineAutocomplete?: boolean
    } = {},
  ): OmniboxSuggestParams => {
    const focusType = options.focusType ?? (input ? 'typed' : 'zero-suggest')
    const keywordMode = nativeKeywordModeRef.current
    const activeKeywordModeEntryMethod =
      keywordMode && input.startsWith(keywordMode.prefix)
        ? keywordMode.entryMethod
        : undefined
    const shouldProbeSpaceKeyword =
      !activeKeywordModeEntryMethod &&
      keywordSpaceTriggeringEnabledRef.current &&
      shouldProbeNativeSpaceKeywordMode(input)
    const keywordModeEntryMethod =
      activeKeywordModeEntryMethod ??
      (shouldProbeSpaceKeyword ? 'space-at-end' : undefined)
    const preferKeyword = Boolean(keywordModeEntryMethod)
    if (shouldProbeSpaceKeyword || keywordModeEntryMethod) {
      logOmniboxKeywordDebug('address-bar.keyword-suggest-params', 'building native suggest params', {
        input,
        focusType,
        keywordMode: summarizeKeywordDebugMode(keywordMode),
        activeKeywordModeEntryMethod,
        shouldProbeSpaceKeyword,
        keywordModeEntryMethod,
        preferKeyword,
        preventInlineAutocomplete:
          options.preventInlineAutocomplete === true || Boolean(keywordModeEntryMethod),
      })
    }
    return {
      input,
      cursorPosition: input.length,
      focusType,
      currentUrl: omniboxCurrentPageUrl(url),
      preventInlineAutocomplete:
        options.preventInlineAutocomplete === true || Boolean(keywordModeEntryMethod),
      preferKeyword,
      allowExactKeywordMatch: true,
      waitForDone: focusType === 'zero-suggest',
      maxResults: NATIVE_OMNIBOX_RESULT_BATCH_SIZE,
      ...(keywordModeEntryMethod ? { keywordModeEntryMethod } : {}),
    }
  }, [url])

  const mapNativeSuggestionResult = useCallback(async (
    result: OmniboxSuggestionResult,
    input: string,
    promptId: string,
    options: {
      preserveNativeAuthority?: boolean
    } = {},
  ): Promise<OmnibarOverlaySuggestion[]> => {
    const preserveNativeAuthority = options.preserveNativeAuthority === true
    const fallbackSearchSuggestion = (): OmnibarOverlaySuggestion[] =>
      buildTypedSearchFallback({
        id: `${promptId}:typed-search`,
        query: input.trim(),
        searchDescription: lastSearchDescriptionRef.current,
      })
    const visibleNativeSuggestions = preserveNativeAuthority
      ? result.suggestions
      : selectVisibleNativeSuggestions(result.suggestions, input)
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
      const isTailSearch = item.type === 'search-suggest-tail'
      const searchText = item.fillIntoEdit || item.contents || input.trim()
      const destinationUrl = preserveNativeAuthority
        ? item.destinationUrl
        : isGenericSearch
        ? normalizeAddressBarInput(searchText, isValidAddressBarUrl, { searchProvider })
        : item.destinationUrl
      const searchHistoryProvider = getBuiltInSearchProviderForSearchUrl(destinationUrl)
      const searchHistoryText = extractSearchTermsFromUrl(destinationUrl)
      const isSearchEngineHistorySuggestion = Boolean(
        isPageLike &&
        searchHistoryProvider &&
        searchHistoryText,
      )
      const isExtensionOmniboxItem = item.provider === 'extension-omnibox' ||
        isExtensionKeywordSuggestion(item.type)
      const keywordLabel = isExtensionOmniboxItem
        ? item.description || item.keywordPlaceholder || item.keyword
        : item.keywordPlaceholder || item.description || item.keyword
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
      const shouldUseSavedPageFavicon = (isPageLike || searchSuggestionHasWebsiteFavicon) &&
        isHttpWebsiteUrl(destinationUrl)
      if (shouldUseSavedPageFavicon) {
        const capableWebContents = webContents as OmniboxCapableWebContents | null
        faviconDataUri =
          getCachedFaviconDataUri(destinationUrl) ??
          (await ensureSavedPageFaviconDataUri(destinationUrl, capableWebContents) ?? undefined)
      }
      if (!faviconDataUri && (!isSearch || isAnswer || primaryImageUrl || searchSuggestionHasWebsiteFavicon)) {
        const faviconSource = primaryImageUrl || item.faviconUrl
        faviconDataUri =
          getCachedFaviconDataUri(faviconSource) ??
          (await ensureFaviconDataUri(faviconSource) ?? undefined)
      }
      const title = isAnswer && item.answerHeadline
        ? item.answerHeadline
        : isSearchEngineHistorySuggestion
        ? searchHistoryText || destinationUrl
        : isPageLike
        ? item.description || item.contents || destinationUrl
        : isTailSearch
        ? formatTailSuggestionTitle(item)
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
        : isTailSearch
        ? ''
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
        contentsPrefix: item.contentsPrefix,
        fillIntoEdit: item.fillIntoEdit,
        inlineAutocompletion: item.inlineAutocompletion,
        type: isSearchEngineHistorySuggestion ? 'search-history' : item.type,
        provider: item.provider,
        requestId: preserveNativeAuthority || !isGenericSearch ? result.requestId : undefined,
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
        nativeLineIndex: item.nativeLineIndex ?? index,
        deletable: item.deletable,
      }
    }))
    const mappedSuggestions = suggestions.length > 0
      ? preserveNativeAuthority ? suggestions : dedupeSearchSuggestions(suggestions)
      : preserveNativeAuthority ? [] : fallbackSearchSuggestion()
    return applyKeywordScopePrimer(
      mappedSuggestions,
      promptId,
      input,
      nativeKeywordModeRef.current,
    )
  }, [searchProvider, webContents])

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
      const inputVersion = options.inputVersion ?? latestOmnibarInputVersionRef.current
      if (!trimmed) {
        storeNativeSuggestions([])
        return []
      }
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
      const localScopedSuggestions = buildLocalScopedSuggestions(promptId, input)
      if (localScopedSuggestions !== null) {
        storeNativeSuggestions(localScopedSuggestions)
        return localScopedSuggestions
      }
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
        const suggestParams = buildNativeSuggestParams(input, {
          focusType: options.focusType,
          preventInlineAutocomplete: options.preventInlineAutocomplete,
        })
        result = await omnibox.suggest(suggestParams)
        if (
          suggestParams.focusType === 'typed' &&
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
      if (shouldProbeNativeSpaceKeywordMode(input) || nativeKeywordModeRef.current) {
        logOmniboxKeywordDebug('address-bar.native-suggest-result', 'native suggest returned keyword candidates', {
          promptId,
          input,
          done: result.done,
          requestId: result.requestId,
          defaultIndex: result.defaultIndex,
          selection: result.selection,
          keywordSpaceTriggeringEnabled: result.keywordSpaceTriggeringEnabled,
          activeKeywordMode: summarizeKeywordDebugMode(nativeKeywordModeRef.current),
          rows: result.suggestions.map((item, index) =>
            summarizeNativeSuggestionForKeywordDebug(item, index)),
        })
      }
      let finalSuggestions = await mapNativeSuggestionResult(result, input, promptId)
      if (!isCurrentRequest()) return null
      finalSuggestions = syncNativeKeywordModeFromSuggestions(input, promptId, finalSuggestions)
      if (shouldProbeNativeSpaceKeywordMode(input) || nativeKeywordModeRef.current) {
        logOmniboxKeywordDebug('address-bar.native-final-suggestions', 'mapped suggestions ready for overlay', {
          promptId,
          input,
          keywordMode: summarizeKeywordDebugMode(nativeKeywordModeRef.current),
          rows: finalSuggestions.map((suggestion, index) =>
            summarizeOverlaySuggestionForKeywordDebug(suggestion, index)),
        })
      }
      storeNativeSuggestions(finalSuggestions)
      return finalSuggestions
    },
    [
      buildLocalScopedSuggestions,
      buildNativeSuggestParams,
      mapNativeSuggestionResult,
      storeNativeSuggestions,
      syncNativeKeywordModeFromSuggestions,
      webContents,
    ],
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
      const updateStartedAtMs = window.performance.now()
      recordBenchmarkEvent('addressBar.nativeOmnibar.requestUpdate.start', {
        inputVersion: options.inputVersion ?? null,
        promptId: targetPromptId,
        queryLength: query.length,
      })
      const next = await loadNativeSuggestions(targetPromptId, query, options)
      if (!next) {
        recordBenchmarkDuration('addressBar.nativeOmnibar.requestUpdate.skipped', updateStartedAtMs, {
          promptId: targetPromptId,
          reason: 'no-suggestions',
        })
        return null
      }
      if (nativeOmnibarPromptRef.current !== targetPromptId) {
        recordBenchmarkDuration('addressBar.nativeOmnibar.requestUpdate.skipped', updateStartedAtMs, {
          promptId: targetPromptId,
          reason: 'stale-prompt',
        })
        return null
      }
      // Drop stale results whose query no longer matches what the user
      // has typed; otherwise an older in-flight suggest would briefly
      // overwrite the fresh fallback with a shorter first-row title.
      if (latestQueryRef.current !== query.trim()) {
        recordBenchmarkDuration('addressBar.nativeOmnibar.requestUpdate.skipped', updateStartedAtMs, {
          promptId: targetPromptId,
          reason: 'stale-query',
        })
        return null
      }
      const updated = await updateNativeOmnibarOverlay(targetPromptId, next, {
        selection: null,
        defaultIndex: null,
      })
      recordBenchmarkDuration('addressBar.nativeOmnibar.requestUpdate.result', updateStartedAtMs, {
        promptId: targetPromptId,
        suggestionsCount: next.length,
        updated: Boolean(updated),
      })
      return { count: next.length, updated: Boolean(updated) }
    },
    [loadNativeSuggestions, updateNativeOmnibarOverlay],
  )

  const updateNativeOmniboxSessionInput = useCallback((
    input: string,
    options: {
      focusType?: 'typed' | 'zero-suggest'
      preventInlineAutocomplete?: boolean
    } = {},
  ): boolean => {
    const updateStartedAtMs = window.performance.now()
    const sessionId = nativeOmniboxSessionIdRef.current
    const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    if (!sessionId || !omnibox?.updateSessionInput) {
      recordBenchmarkDuration('addressBar.nativeOmniboxSession.updateInput.skipped', updateStartedAtMs, {
        hasSessionId: Boolean(sessionId),
        inputLength: input.length,
        webContentsId: webContents?.id ?? null,
      })
      return false
    }
    const params = buildNativeSuggestParams(input, options)
    const { input: inputText, ...sessionOptions } = params
    try {
      void Promise.resolve(
        omnibox.updateSessionInput(sessionId, inputText, sessionOptions),
      ).then(() => {
        recordBenchmarkDuration('addressBar.nativeOmniboxSession.updateInput.result', updateStartedAtMs, {
          inputLength: input.length,
          sessionId,
          webContentsId: webContents?.id ?? null,
        })
      }, (error) => {
        recordBenchmarkDuration('addressBar.nativeOmniboxSession.updateInput.failed', updateStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          inputLength: input.length,
          sessionId,
          webContentsId: webContents?.id ?? null,
        })
        console.warn('[address-bar] native omnibox session input failed', error)
      })
    } catch (error) {
      recordBenchmarkDuration('addressBar.nativeOmniboxSession.updateInput.failed', updateStartedAtMs, {
        error: error instanceof Error ? error.message : String(error),
        inputLength: input.length,
        sessionId,
        webContentsId: webContents?.id ?? null,
      })
      console.warn('[address-bar] native omnibox session input failed', error)
      return false
    }
    recordBenchmarkDuration('addressBar.nativeOmniboxSession.updateInput.dispatched', updateStartedAtMs, {
      inputLength: input.length,
      sessionId,
      webContentsId: webContents?.id ?? null,
    })
    return true
  }, [buildNativeSuggestParams, webContents])

  const setNativeOmniboxSessionSelection = useCallback((
    selection: OmniboxSessionSelection,
  ): boolean => {
    const sessionId = nativeOmniboxSessionIdRef.current
    const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    if (!sessionId || !omnibox?.setSelection) {
      return false
    }
    try {
      void Promise.resolve(omnibox.setSelection(sessionId, selection)).catch((error) => {
        console.warn('[address-bar] native omnibox selection sync failed', error)
      })
      return true
    } catch (error) {
      console.warn('[address-bar] native omnibox selection sync failed', error)
      return false
    }
  }, [webContents])

  const activateNativeOmniboxKeyword = useCallback((
    selection: OmniboxSessionSelection,
  ): void => {
    const sessionId = nativeOmniboxSessionIdRef.current
    const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    if (!sessionId || !omnibox?.activateKeyword) {
      return
    }
    try {
      void Promise.resolve(omnibox.activateKeyword(sessionId, selection)).catch((error) => {
        console.warn('[address-bar] native omnibox keyword activation failed', error)
      })
    } catch (error) {
      console.warn('[address-bar] native omnibox keyword activation failed', error)
    }
  }, [webContents])

  const startNativeOmniboxSession = useCallback((
    promptId: string,
    _initialInput: string,
  ): boolean => {
    const sessionStartQueuedAtMs = window.performance.now()
    const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    if (!omnibox?.startSession || !omnibox?.updateSessionInput || !omnibox?.onResultChanged) {
      recordBenchmarkDuration('addressBar.nativeOmniboxSession.start.skipped', sessionStartQueuedAtMs, {
        promptId,
        reason: 'missing-api',
        webContentsId: webContents?.id ?? null,
      })
      return false
    }
    const startSession = omnibox.startSession
    const onResultChanged = omnibox.onResultChanged
    if (nativeOmniboxSessionIdRef.current || nativeOmniboxSessionStartingPromptRef.current === promptId) {
      recordBenchmarkDuration('addressBar.nativeOmniboxSession.start.skipped', sessionStartQueuedAtMs, {
        hasSessionId: Boolean(nativeOmniboxSessionIdRef.current),
        promptId,
        reason: 'already-started',
        webContentsId: webContents?.id ?? null,
      })
      return true
    }
    nativeOmniboxSessionStartingPromptRef.current = promptId
    recordBenchmarkEvent('addressBar.nativeOmniboxSession.start.queued', {
      inputLength: _initialInput.length,
      promptId,
      webContentsId: webContents?.id ?? null,
    })
    // Self-heal: omnibox session results arrive over the tab's per-tab event
    // pipe (holder client_->OnOmniboxResultChanged). A browser-created tab
    // (main-process Cmd+T burst, session restore) may have no pipe bound in
    // this renderer, in which case the session starts fine but results never
    // arrive. Rebinding here re-arms the suggest subscription per omnibox
    // open, converting the single-shot failure mode into a self-recovery.
    // No-op when the pipe is already live or on older forks.
    try {
      webContents?.ensureEventClientBinding()
    } catch {
      // Fork binding mid-teardown; suggestions fall back to one-shot suggest.
    }
    void (async () => {
      let sessionId = ''
      try {
        const nativeStartStartedAtMs = window.performance.now()
        const session = await startSession({
          currentUrl: omniboxCurrentPageUrl(url),
          maxResults: NATIVE_OMNIBOX_RESULT_BATCH_SIZE,
        })
        recordBenchmarkDuration('addressBar.nativeOmniboxSession.start.nativeResult', nativeStartStartedAtMs, {
          hasSessionId: Boolean(session?.sessionId),
          promptId,
          webContentsId: webContents?.id ?? null,
        })
        sessionId = session?.sessionId ?? ''
        if (!sessionId) return
        if (nativeOmnibarPromptRef.current !== promptId) {
          recordBenchmarkDuration('addressBar.nativeOmniboxSession.start.stalePrompt', sessionStartQueuedAtMs, {
            promptId,
            sessionId,
            webContentsId: webContents?.id ?? null,
          })
          await Promise.resolve(omnibox.closeSession?.(sessionId))
          return
        }
        nativeOmniboxSessionIdRef.current = sessionId
        omniboxBatchGateRef.current.reset()
        nativeOmnibarResultUnsubscribeRef.current?.()
        nativeOmnibarResultUnsubscribeRef.current = onResultChanged((event) => {
          if (event.sessionId !== sessionId) return
          const resultStartedAtMs = window.performance.now()
          void (async () => {
            const resultInput = event.result.input ?? latestOmnibarInputRef.current
            if (
              nativeOmnibarPromptRef.current !== promptId ||
              latestOmnibarInputRef.current !== resultInput ||
              latestQueryRef.current !== resultInput.trim()
            ) {
              recordBenchmarkDuration('addressBar.nativeOmniboxSession.result.skipped', resultStartedAtMs, {
                promptId,
                reason: 'stale-input-or-prompt',
                sessionId,
                suggestionsCount: event.result.suggestions.length,
              })
              return
            }
            const resultSeq = typeof event.result.resultSeq === 'number'
              ? event.result.resultSeq
              : null
            omniboxBatchGateRef.current.noteReceived(resultInput, resultSeq)
            keywordSpaceTriggeringEnabledRef.current =
              event.result.keywordSpaceTriggeringEnabled !== false
            activeSuggestRequestRef.current = event.result.requestId || null
            logSearchDebug('H3', 'address-bar.session.result', 'wc.omnibox session result changed', {
              query: resultInput,
              count: event.result.suggestions.length,
              done: event.result.done,
              types: event.result.suggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS).map((item) => item.type),
            })
            if (shouldProbeNativeSpaceKeywordMode(resultInput) || nativeKeywordModeRef.current) {
              logOmniboxKeywordDebug('address-bar.session-result', 'native session returned keyword candidates', {
                promptId,
                sessionId,
                input: resultInput,
                done: event.result.done,
                requestId: event.result.requestId,
                defaultIndex: event.result.defaultIndex,
                selection: event.result.selection,
                keywordSpaceTriggeringEnabled: event.result.keywordSpaceTriggeringEnabled,
                activeKeywordMode: summarizeKeywordDebugMode(nativeKeywordModeRef.current),
                rows: event.result.suggestions.map((item, index) =>
                  summarizeNativeSuggestionForKeywordDebug(item, index)),
              })
            }
            const localScopedSuggestions = buildLocalScopedSuggestions(promptId, resultInput)
            if (localScopedSuggestions !== null) {
              storeNativeSuggestions(localScopedSuggestions)
              await updateNativeOmnibarOverlay(promptId, localScopedSuggestions, {
                selection: null,
                defaultIndex: null,
              })
              recordBenchmarkDuration('addressBar.nativeOmniboxSession.result.localScope', resultStartedAtMs, {
                promptId,
                sessionId,
                suggestionsCount: localScopedSuggestions.length,
              })
              return
            }
            let next = await mapNativeSuggestionResult(event.result, resultInput, promptId, {
              preserveNativeAuthority: true,
            })
            if (
              nativeOmnibarPromptRef.current !== promptId ||
              latestOmnibarInputRef.current !== resultInput ||
              latestQueryRef.current !== resultInput.trim()
            ) {
              return
            }
            if (!omniboxBatchGateRef.current.shouldApply(resultInput, resultSeq)) {
              recordBenchmarkDuration('addressBar.nativeOmniboxSession.result.skipped', resultStartedAtMs, {
                promptId,
                reason: 'stale-result-sequence',
                resultSeq,
                sessionId,
              })
              return
            }
            next = syncNativeKeywordModeFromSuggestions(resultInput, promptId, next)
            if (shouldProbeNativeSpaceKeywordMode(resultInput) || nativeKeywordModeRef.current) {
              logOmniboxKeywordDebug('address-bar.session-final-suggestions', 'mapped session suggestions ready for overlay', {
                promptId,
                sessionId,
                input: resultInput,
                keywordMode: summarizeKeywordDebugMode(nativeKeywordModeRef.current),
                rows: next.map((suggestion, index) =>
                  summarizeOverlaySuggestionForKeywordDebug(suggestion, index)),
              })
            }
            storeNativeSuggestions(next)
            await updateNativeOmnibarOverlay(promptId, next, {
              selection: overlaySelectionFromSessionResult(event.result.selection, next),
              defaultIndex: defaultIndexFromSessionResult(event.result.defaultIndex),
              defaultMatchChanged: event.result.defaultMatchChanged !== false,
              resultSeq: resultSeq ?? undefined,
              sessionId,
              done: event.result.done === true,
            })
            recordBenchmarkDuration('addressBar.nativeOmniboxSession.result.processed', resultStartedAtMs, {
              done: event.result.done,
              promptId,
              sessionId,
              suggestionsCount: next.length,
            })
          })().catch((error) => {
            recordBenchmarkDuration('addressBar.nativeOmniboxSession.result.failed', resultStartedAtMs, {
              error: error instanceof Error ? error.message : String(error),
              promptId,
              sessionId,
              suggestionsCount: event.result.suggestions.length,
            })
            console.warn('[address-bar] native omnibox session result failed', error)
          })
        })
        if (latestOmnibarInputRef.current.trim().length > 0) {
          updateNativeOmniboxSessionInput(latestOmnibarInputRef.current)
        }
        recordBenchmarkDuration('addressBar.nativeOmniboxSession.start.total', sessionStartQueuedAtMs, {
          promptId,
          sessionId,
          webContentsId: webContents?.id ?? null,
        })
      } catch (error) {
        recordBenchmarkDuration('addressBar.nativeOmniboxSession.start.failed', sessionStartQueuedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          promptId,
          sessionId: sessionId || null,
          webContentsId: webContents?.id ?? null,
        })
        console.warn('[address-bar] native omnibox session start failed', error)
        if (sessionId) {
          await Promise.resolve(omnibox.closeSession?.(sessionId)).catch(() => undefined)
        }
        if (nativeOmniboxSessionIdRef.current === sessionId) {
          nativeOmniboxSessionIdRef.current = null
        }
        if (nativeOmnibarPromptRef.current === promptId) {
          void requestNativeOmnibarUpdate(promptId, latestOmnibarInputRef.current, {
            inputVersion: latestOmnibarInputVersionRef.current,
          }).catch((fallbackError) => {
            console.warn('[address-bar] native omnibox session fallback failed', fallbackError)
          })
        }
      } finally {
        if (nativeOmniboxSessionStartingPromptRef.current === promptId) {
          nativeOmniboxSessionStartingPromptRef.current = null
        }
      }
    })()
    return true
  }, [
    buildLocalScopedSuggestions,
    mapNativeSuggestionResult,
    requestNativeOmnibarUpdate,
    storeNativeSuggestions,
    syncNativeKeywordModeFromSuggestions,
    updateNativeOmnibarOverlay,
    updateNativeOmniboxSessionInput,
    url,
    webContents,
  ])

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
          onSubmit('radius://settings/security')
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

    const currentTabs = readTabs()
    const sourceTabId = splitMenuSourceTabId ?? activeTabId
    const tabIdsToExclude =
      splitMenuExcludedTabIds && splitMenuExcludedTabIds.length > 0
        ? splitMenuExcludedTabIds
        : sourceTabId === null
          ? []
          : [sourceTabId]
    const excludedTabIds = new Set(tabIdsToExclude)
    const faviconPromises: Promise<string | null>[] = []
    for (const tab of currentTabs) {
      if (excludedTabIds.has(tab.tabId)) continue
      faviconPromises.push(ensureFaviconDataUri(tab.favicons[0]))
    }
    await Promise.all(faviconPromises)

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
        tabs: buildSplitWithTabMenuEntries(
          sourceTabId ?? -1,
          currentTabs,
          getCachedFaviconDataUri,
          excludedTabIds,
        ),
        commands: buildSplitMenuCommands(sourceTabId, splitMenuExcludedTabIds),
      })
      if (response.action === 'select' && typeof response.tabId === 'number') {
        await onSplitWithTab?.(response.tabId)
      } else if (response.action === 'new-tab') {
        await onSplitWithNewTab?.()
      } else if (response.action === 'move-tab-left') {
        await onMoveSplitLeft?.(sourceTabId)
      } else if (response.action === 'move-tab-right') {
        await onMoveSplitRight?.(sourceTabId)
      } else if (response.action === 'add-left-split') {
        await onAddLeftSplit?.(sourceTabId)
      } else if (response.action === 'add-right-split') {
        await onAddRightSplit?.(sourceTabId)
      } else if (response.action === 'separate-tab-from-split') {
        await onSeparateSplitTab?.(sourceTabId)
      }
    } catch (error) {
      console.error('[address-bar] split-with-tab menu failed', error)
    } finally {
      unsubscribePreview?.()
      onPopoverPreviewTab?.(null)
      setSplitMenuOpen(false)
    }
  }, [
    activeTabId,
    onPopoverPreviewTab,
    onAddLeftSplit,
    onAddRightSplit,
    onMoveSplitLeft,
    onMoveSplitRight,
    onSeparateSplitTab,
    onSplitWithNewTab,
    onSplitWithTab,
    readTabs,
    splitMenuExcludedTabIds,
    splitMenuOpen,
    splitMenuSourceTabId,
  ])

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
        onSubmit('radius://settings/clearBrowserData')
        return true
      case 'manage-passwords':
        onSubmit('radius://password-manager/passwords')
        return true
      default:
        console.warn('[address-bar] unsupported native omnibox action command', command)
        return false
    }
  }, [onShare, onSubmit])

  const openPageSearch = useCallback((query: string): boolean => {
    const trimmed = query.trim()
    if (!trimmed) return false
    window.dispatchEvent(
      new CustomEvent(FIND_COMMAND_EVENT, {
        detail: {
          command: 'open',
          query: trimmed,
        },
      }),
    )
    return true
  }, [])

  const handleNativeOmnibar = useCallback(async (options: {
    selectInitialText?: boolean
    focusIntent: BrowserFocusIntent
  }): Promise<boolean> => {
    const omnibarStartedAtMs = window.performance.now()
    recordFocusDebug('omnibar.open-request', { activeTabId, intent: options.focusIntent, alreadyOpen: nativeOmnibarOpenRef.current })
    if (isPagePopupChrome) {
      recordBenchmarkDuration('addressBar.nativeOmnibar.skipped', omnibarStartedAtMs, {
        reason: 'page-popup-chrome',
      })
      return false
    }
    if (nativeOmnibarOpenRef.current) {
      const sameOwner = nativeOmnibarOwnershipRef.current.matchesTarget(
        activeTabId,
        webContents?.id ?? null,
      )
      recordBenchmarkDuration('addressBar.nativeOmnibar.retargetExisting', omnibarStartedAtMs, {
        activeTabId,
        reason: sameOwner ? 'already-open-same-owner' : 'owner-changed',
      })
      if (sameOwner) {
        nativeOmnibarFocusIntentRef.current = options.focusIntent
        retargetOpenBlankNewtabOmnibar('focus-existing')
        return true
      }
      hideNativeOmnibar('owner-changed')
    }
    if (typeof window.browserShell?.isOmnibarOverlayAvailable === 'function') {
      const availabilityStartedAtMs = window.performance.now()
      const availability = window.browserShell.isOmnibarOverlayAvailable()
      const available = typeof availability === 'boolean'
        ? availability
        : await availability
      recordBenchmarkDuration('addressBar.nativeOmnibar.availability', availabilityStartedAtMs, {
        available,
        synchronous: typeof availability === 'boolean',
      })
      if (!available) return false
    }
    if (!isCurrentBrowserFocusIntent(options.focusIntent)) return true
    const node = addressBarRootRef.current
    if (!node || !window.browserShell?.showOmnibarOverlay) {
      recordBenchmarkDuration('addressBar.nativeOmnibar.skipped', omnibarStartedAtMs, {
        hasNode: Boolean(node),
        hasOverlayApi: Boolean(window.browserShell?.showOmnibarOverlay),
        reason: 'missing-node-or-api',
      })
      return false
    }

    const opensAsEmptyChatInput = isChatPageUrl(url)
    const opensAsEmptyInput = isBlankUrl(url) || isNewtabUrl(url) || opensAsEmptyChatInput
    const rawInitialValue = opensAsEmptyInput ? '' : url
    const friendlyInitialValue = opensAsEmptyChatInput ? '' : addressBarDisplayValue
    const initialValue = friendlyInitialValue || rawInitialValue
    const selectInitialText = options.selectInitialText !== false
    const isShowingFriendlyUrlValue = Boolean(friendlyInitialValue && friendlyInitialValue !== rawInitialValue)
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
    recordBenchmarkEvent('addressBar.nativeOmnibar.start', {
      activeTabId,
      initialValueLength: initialValue.length,
      opensAsEmptyChatInput,
      opensAsEmptyInput,
      promptId,
      selectInitialText,
      url,
      webContentsId: webContents?.id ?? null,
    })

    nativeOmnibarOpenRef.current = true
    nativeOmnibarPromptRef.current = promptId
    nativeOmnibarFocusIntentRef.current = options.focusIntent
    recordFocusDebug('omnibar.open', { promptId, activeTabId, intent: options.focusIntent })
    nativeOmnibarOwnershipRef.current.claim({
      promptId,
      tabId: activeTabId,
      webContents: webContents ?? null,
      webContentsId: webContents?.id ?? null,
    })
    latestQueryRef.current = initialValue.trim()
    latestOmnibarInputRef.current = initialValue
    nativeKeywordModeRef.current = null
    nativeOmniboxSelectionRef.current = null
    nativeOmniboxDefaultIndexRef.current = null
    lastNativeOverlayPayloadSignatureRef.current = ''
    latestOmnibarInputVersionRef.current += 1
    const initialInputVersion = latestOmnibarInputVersionRef.current
    inputRef.current?.blur()
    const sessionCapableOmnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
    const canUseStreamingOmniboxSession = !isShowingFriendlyUrlValue &&
      Boolean(
        sessionCapableOmnibox?.startSession &&
        sessionCapableOmnibox.updateSessionInput &&
        sessionCapableOmnibox.onResultChanged,
      )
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
      : canUseStreamingOmniboxSession
      ? []
      : buildTypedSearchFallback({
          id: `${promptId}:typed-search`,
          query: initialValue,
          searchDescription: lastSearchDescriptionRef.current,
        })
    storeNativeSuggestions(suggestions)
    recordBenchmarkDuration('addressBar.nativeOmnibar.prepare', omnibarStartedAtMs, {
      canUseStreamingOmniboxSession,
      initialSuggestionsCount: suggestions.length,
      initialValueLength: initialValue.length,
      promptId,
      webContentsId: webContents?.id ?? null,
    })
    lastNativeOverlayPayloadSignatureRef.current = overlayPayloadSignature(
      suggestions,
      overlayScopeForKeywordMode(nativeKeywordModeRef.current),
      null,
      null,
      true,
    )
    if (nativeOmnibarPromptRef.current !== promptId) {
      return true
    }
    const unsubscribeInput = window.browserShell.onOmnibarOverlayInput((event) => {
      if (event.promptId !== promptId) return
      recordBenchmarkEvent('addressBar.nativeOmnibar.input', {
        promptId,
        selectedSuggestionType: event.selectedSuggestion?.type ?? null,
        suggestionsCount: nativeSuggestionsRef.current.length,
        type: event.type ?? 'input',
        valueLength: event.value?.length ?? 0,
      })
      if (event.type === 'selection') {
        if (event.selectedSuggestion?.type === 'keyword-scope-placeholder') {
          return
        }
        if (!event.selectedSuggestion?.requestId) {
          return
        }
        setNativeOmniboxSessionSelection({
          line: event.selectedSuggestion?.nativeLineIndex ?? event.selectedSuggestion?.index ?? -1,
          actionIndex: event.selectedSuggestion.actionIndex ?? 0,
          state: event.selectedSuggestion.actionIndex !== undefined ? 'action' : 'normal',
          matchId: event.selectedSuggestion.id,
        })
        return
      }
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
            index: selectedSuggestion.nativeLineIndex ?? selectedSuggestion.index,
          })
          if (!deleted || nativeOmnibarPromptRef.current !== promptId) return
          const remaining = nativeSuggestionsRef.current.filter((suggestion) =>
            suggestion.id !== selectedSuggestion.id ||
            suggestion.requestId !== selectedSuggestion.requestId
          )
          const hasStreamingSession = Boolean(nativeOmniboxSessionIdRef.current)
          const nextSuggestions = remaining.length > 0
            ? remaining
            : hasStreamingSession
            ? []
            : buildTypedSearchFallback({
                id: `${promptId}:typed-search`,
                query: latestOmnibarInputRef.current,
                searchDescription: lastSearchDescriptionRef.current,
              })
          storeNativeSuggestions(nextSuggestions)
          await updateNativeOmnibarOverlay(promptId, nextSuggestions, {
            selection: null,
            defaultIndex: null,
          })
          if (updateNativeOmniboxSessionInput(latestOmnibarInputRef.current)) {
            return
          }
          const refreshed = await loadNativeSuggestions(promptId, latestOmnibarInputRef.current)
          if (!refreshed || nativeOmnibarPromptRef.current !== promptId) return
          await updateNativeOmnibarOverlay(promptId, refreshed, {
            selection: null,
            defaultIndex: null,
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
      const previousKeywordMode = nativeKeywordModeRef.current
      const previousKeywordModeKey = keywordModeStateKey(previousKeywordMode)
      const keywordMode = keywordModeForValue(nextValue, nativeSuggestionsRef.current)
      const keywordModePrefix = keywordModePrefixForValue(nextValue, nativeSuggestionsRef.current)
      if (
        keywordMode &&
        (event.keywordHintActivated || keywordSpaceTriggeringEnabledRef.current)
      ) {
        nativeKeywordModeRef.current = {
          entryMethod: event.keywordHintActivated ? 'tab' : 'space-at-end',
          prefix: keywordMode.prefix,
          label: keywordMode.label,
        }
        if (event.keywordHintActivated && event.selectedSuggestion) {
          activateNativeOmniboxKeyword({
            line: event.selectedSuggestion.nativeLineIndex ?? event.selectedSuggestion.index,
            actionIndex: 0,
            state: 'keyword',
            matchId: event.selectedSuggestion.id,
          })
        }
      } else if (keywordModePrefix && !event.keywordHintActivated) {
        nativeKeywordModeRef.current = null
      } else if (
        nativeKeywordModeRef.current &&
        !nextValue.startsWith(nativeKeywordModeRef.current.prefix)
      ) {
        nativeKeywordModeRef.current = null
      }
      const localScope = parseLocalOmnibarScopeInput(
        nextValue,
        nativeKeywordModeRef.current?.prefix,
      )
      if (localScope && !nativeKeywordModeRef.current) {
        nativeKeywordModeRef.current = {
          entryMethod: 'space-at-end',
          prefix: localScope.prefix,
          label: localKeywordModeLabel(localScope.prefix),
        }
      }
      const keywordModeChanged =
        previousKeywordModeKey !== keywordModeStateKey(nativeKeywordModeRef.current)
      if (
        nextValue.endsWith(' ') ||
        previousKeywordMode ||
        nativeKeywordModeRef.current ||
        keywordMode ||
        keywordModePrefix
      ) {
        logOmniboxKeywordDebug('address-bar.overlay-input', 'processed native overlay input event', {
          promptId,
          type: event.type ?? 'input',
          value: nextValue,
          trimmedValue: trimmedNextValue,
          keywordHintActivated: event.keywordHintActivated === true,
          preventInlineAutocomplete: event.preventInlineAutocomplete === true,
          selectedSuggestion: summarizeSelectedSuggestionForKeywordDebug(event.selectedSuggestion),
          keywordSpaceTriggeringEnabled: keywordSpaceTriggeringEnabledRef.current,
          previousKeywordMode: summarizeKeywordDebugMode(previousKeywordMode),
          cachedKeywordMode: summarizeKeywordDebugMode(keywordMode),
          cachedKeywordModePrefix: keywordModePrefix,
          nextKeywordMode: summarizeKeywordDebugMode(nativeKeywordModeRef.current),
          keywordModeChanged,
          cachedRows: nativeSuggestionsRef.current.map((suggestion, index) =>
            summarizeOverlaySuggestionForKeywordDebug(suggestion, index)),
        })
      }
      latestOmnibarInputVersionRef.current += 1
      const inputVersion = latestOmnibarInputVersionRef.current
      if (!trimmedNextValue) {
        storeNativeSuggestions([])
        void updateNativeOmnibarOverlay(promptId, [], {
          selection: null,
          defaultIndex: null,
        })
        return
      }
      if (isShowingFriendlyUrlValue && trimmedNextValue === initialValue.trim()) {
        storeNativeSuggestions(suggestions)
        void updateNativeOmnibarOverlay(promptId, suggestions, {
          selection: null,
          defaultIndex: null,
        })
        return
      }
      const localScopedSuggestions = buildLocalScopedSuggestions(promptId, nextValue)
      if (localScopedSuggestions !== null) {
        storeNativeSuggestions(localScopedSuggestions)
        void updateNativeOmnibarOverlay(promptId, localScopedSuggestions, {
          selection: null,
          defaultIndex: null,
        })
        return
      }
      if (updateNativeOmniboxSessionInput(nextValue, {
        preventInlineAutocomplete: event.preventInlineAutocomplete === true,
      })) {
        if (keywordModeChanged) {
          void updateNativeOmnibarOverlay(promptId, nativeSuggestionsRef.current)
        }
        return
      }
      if (startNativeOmniboxSession(promptId, nextValue)) {
        if (keywordModeChanged) {
          void updateNativeOmnibarOverlay(promptId, nativeSuggestionsRef.current)
        }
        return
      }
      const fallbackSuggestions = applyKeywordScopePrimer(
        buildTypedSearchFallback({
          id: `${promptId}:typed-search`,
          query: nextValue,
          searchDescription: lastSearchDescriptionRef.current,
        }),
        promptId,
        nextValue,
        nativeKeywordModeRef.current,
      )
      if (fallbackSuggestions.length > 0) {
        storeNativeSuggestions(fallbackSuggestions)
        void updateNativeOmnibarOverlay(promptId, fallbackSuggestions, {
          selection: null,
          defaultIndex: null,
        })
      }
      suggestDebounceRef.current = window.setTimeout(() => {
        suggestDebounceRef.current = null
        void requestNativeOmnibarUpdate(promptId, nextValue, {
          inputVersion,
          preventInlineAutocomplete: event.preventInlineAutocomplete === true,
        })
          .catch((error) => {
            console.warn('[address-bar] native omnibar suggestions failed', error)
          })
      }, 50)
    })
    nativeOmnibarInputUnsubscribeRef.current = unsubscribeInput
    let restorePageOnClose = true
    try {
      const overlayShowStartedAtMs = window.performance.now()
      recordBenchmarkEvent('addressBar.nativeOmnibar.showCall', {
        accentColor: accentColor ?? null,
        canUseStreamingOmniboxSession,
        initialSuggestionsCount: suggestions.length,
        initialValueLength: initialValue.length,
        promptId,
        webContentsId: webContents?.id ?? null,
      })
      suspendPageForNativeOmnibar()
      const overlayResponse = window.browserShell.showOmnibarOverlay({
        promptId,
        anchorRect: {
          x: rect.left - 32,
          y: Math.max(0, rect.top - NATIVE_OMNIBAR_TOP_OVERLAP_PX),
          width: rect.width + 32,
          height: 456,
        },
        initialValue,
        selectInitialText,
        placeholder: opensAsEmptyInput ? '' : 'Search or enter URL',
        accentColor,
        scope: overlayScopeForKeywordMode(nativeKeywordModeRef.current),
        suggestions,
      })
      recordBenchmarkDuration('addressBar.nativeOmnibar.showCallReturned', overlayShowStartedAtMs, {
        promptId,
        webContentsId: webContents?.id ?? null,
      })
      const usesStreamingOmniboxSession = canUseStreamingOmniboxSession &&
        initialValue.trim().length > 0 &&
        startNativeOmniboxSession(promptId, initialValue)
      if (!isShowingFriendlyUrlValue && !usesStreamingOmniboxSession && initialValue.trim().length > 0) {
        void requestNativeOmnibarUpdate(promptId, initialValue, {
          inputVersion: initialInputVersion,
        }).catch((error) => {
          console.warn('[address-bar] initial parallel suggestions failed', error)
        })
      }
      const response = await overlayResponse
      recordFocusDebug('omnibar.response', {
        promptId, action: response.action, restorePageFocus: response.restorePageFocus !== false,
        intent: nativeOmnibarFocusIntentRef.current, currentIntent: getBrowserFocusIntent(),
        currentPrompt: nativeOmnibarOwnershipRef.current.isCurrentPrompt(promptId),
      })
      restorePageOnClose = response.restorePageFocus !== false

      if (!nativeOmnibarOwnershipRef.current.isCurrentPrompt(promptId)) {
        return true
      }
      const focusIntent = nativeOmnibarFocusIntentRef.current
      if (!focusIntent || !isCurrentBrowserFocusIntent(focusIntent)) return true

      const responseAction = response.action as string
      recordBenchmarkDuration('addressBar.nativeOmnibar.overlayResponse', overlayShowStartedAtMs, {
        action: responseAction,
        promptId,
        selectedSuggestionType: response.selectedSuggestion?.type ?? null,
        valueLength: response.value?.length ?? 0,
        webContentsId: webContents?.id ?? null,
      })
      if (responseAction === 'fallback') {
        restorePageOnClose = false
        return false
      }
      if (responseAction === 'chat') {
        if (isNewtabUrl(url)) {
          requestBrowserFocus(webContents?.id ?? activeTabId, 'chat-composer')
          getContentViewElement?.()?.focusGuest?.()
        } else {
          onSubmit(NEWTAB_URL)
        }
        return true
      }
      if (responseAction === 'submit') {
        recordBenchmarkEvent('addressBar.nativeOmnibar.submit.start', {
          promptId,
          responseValueLength: response.value?.length ?? 0,
          webContentsId: webContents?.id ?? null,
        })
        await waitForQueuedOmnibarInputEvents()
        const latestSubmittedInput = latestOmnibarInputRef.current.trim()
        let trimmed = (response.value ?? '').trim() || latestSubmittedInput
        if (!trimmed) return true
        let selectedNativeSuggestion = findSubmittedNativeSuggestion(
          response,
          trimmed,
          nativeSuggestionsRef.current,
          nativeSuggestionByUrlRef.current,
        )
        let selectedSuggestion = selectedNativeSuggestion.suggestion
        if (shouldPreferLatestOmnibarInputForSearchSubmission({
          submittedValue: trimmed,
          latestInput: latestSubmittedInput,
          selectedSuggestion,
        })) {
          trimmed = latestSubmittedInput
          selectedNativeSuggestion = { suggestion: undefined, index: -1 }
          selectedSuggestion = undefined
        }
        const selectedActionIndex = response.selectedSuggestion?.actionIndex
        const activeKeywordPrefix =
          (nativeKeywordModeRef.current as NativeKeywordModeState | null)?.prefix
        const localSubmissionScope = parseLocalOmnibarScopeInput(
          trimmed,
          activeKeywordPrefix,
        )
        if (selectedSuggestion?.type === 'page-search') {
          if (openPageSearch(selectedSuggestion.fillIntoEdit || selectedSuggestion.url || trimmed)) {
            return true
          }
        }
        if (localSubmissionScope?.kind === 'page') {
          if (openPageSearch(localSubmissionScope.query)) {
            return true
          }
          return true
        }
        const selectedBrowserSearch = Boolean(
          selectedSuggestion &&
          selectedSuggestion.type !== 'page-search' &&
          isSearchSubmitSuggestion(selectedSuggestion),
        )
        const typedNavigationReason = selectedSuggestion
          ? null
          : classifyNavigationInput(trimmed, { searchProvider }).reason
        const typedBrowserSearch =
          typedNavigationReason === 'search' || typedNavigationReason === 'unsafe-chrome-command'
        const isOmniboxSearch = selectedBrowserSearch || typedBrowserSearch
        const localTabFallback = localSubmissionScope?.kind === 'tabs'
          ? nativeSuggestionsRef.current.find((suggestion) => isOpenTabSuggestion(suggestion))
          : undefined
        const openTabCandidate = findOpenTabSuggestionTarget(
          selectedSuggestion ?? localTabFallback,
          readTabs(),
          activeTabId,
        )
        const openTabTarget = response.selectedSuggestion?.tabSwitchConfirmed === true
          ? openTabCandidate
          : null
        const omnibox = (webContents as OmniboxCapableWebContents | null)?.omnibox
        const disposition = openTabTarget ? 'switch-to-tab' : 'current-tab'
        const nativeLineIndex =
          selectedSuggestion?.nativeLineIndex ?? selectedNativeSuggestion.index
        const selectionPayload = selectedSuggestion?.requestId &&
          selectedSuggestion.id &&
          nativeLineIndex >= 0
          ? {
              requestId: selectedSuggestion.requestId,
              matchId: selectedSuggestion.id,
              index: nativeLineIndex,
              disposition,
            } as const
          : null
        const selectedSuggestionAliasTarget = selectedSuggestion?.url
          ? resolveInternalPageAlias(selectedSuggestion.url)
          : ''
        const selectedSuggestionNeedsRendererNavigation = Boolean(
          selectedSuggestion?.requestId &&
          selectedSuggestion?.url &&
          selectedSuggestionAliasTarget !== selectedSuggestion.url,
        )
        if (
          selectedSuggestion &&
          selectedNativeSuggestion.index >= 0 &&
          selectedSuggestion.type !== 'keyword-scope-placeholder'
        ) {
          setNativeOmniboxSessionSelection({
            line: nativeLineIndex,
            actionIndex: selectedActionIndex ?? 0,
            state: selectedActionIndex !== undefined ? 'action' : 'normal',
            matchId: selectedSuggestion.id,
          })
        }
        const recordSelectionSafely = async () => {
          if (!selectionPayload || !omnibox?.recordSelection) return
          try {
            await omnibox.recordSelection(selectionPayload)
          } catch (error) {
            console.warn('[address-bar] native omnibox selection recording failed', error)
          }
        }
        if (selectedActionIndex !== undefined && selectionPayload) {
          if (!omnibox?.executeAction) {
            console.warn('[address-bar] native omnibox action is unavailable')
            return true
          }
          const actionResult = await omnibox.executeAction({
            ...selectionPayload,
            actionIndex: selectedActionIndex,
          })
          if (actionResult.handled) {
            await recordSelectionSafely()
            if (actionResult.command) {
              await handleNativeOmniboxActionCommand(actionResult.command)
            }
            return true
          }
          console.warn('[address-bar] native omnibox action was not handled', actionResult.error)
          return true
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
          recordBenchmarkEvent('addressBar.nativeOmnibar.submit.switchToTab', {
            promptId,
            targetTabId: openTabTarget.tabId,
            webContentsId: webContents?.id ?? null,
          })
          await onSwitchToTab?.(openTabTarget.tabId)
          return true
        }
        if (
          selectionPayload &&
          selectedSuggestion?.requestId &&
          omnibox?.openSelection &&
          !selectedSuggestionNeedsRendererNavigation
        ) {
          const openResult = await omnibox.openSelection(selectionPayload)
          if (openResult.handled) {
            if (isOmniboxSearch) {
              window.browserShell.productAnalytics?.capture('radius_omnibox_search')
            }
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
          recordBenchmarkEvent('addressBar.nativeOmnibar.submit.reload', {
            promptId,
            reason: 'same-url',
            webContentsId: webContents?.id ?? null,
          })
          onReload?.()
          return true
        }
        if (isShowingFriendlyUrlValue && trimmed === initialValue.trim()) {
          recordBenchmarkEvent('addressBar.nativeOmnibar.submit.reload', {
            promptId,
            reason: 'friendly-url',
            webContentsId: webContents?.id ?? null,
          })
          onReload?.()
          return true
        }
        if (localSubmissionScope?.kind === 'tabs') {
          return true
        }
        const nativeTarget = selectedSuggestion?.requestId && selectedSuggestion.url
          ? selectedSuggestionNeedsRendererNavigation
            ? selectedSuggestionAliasTarget
            : selectedSuggestion.url
          : ''
        if (isOmniboxSearch) {
          window.browserShell.productAnalytics?.capture('radius_omnibox_search')
        }
        const submitTarget = nativeTarget || normalizeAddressBarInput(
          trimmed,
          isValidAddressBarUrl,
          { searchProvider },
        )
        recordBenchmarkEvent('addressBar.nativeOmnibar.submit.navigate', {
          promptId,
          selectedSuggestionType: selectedSuggestion?.type ?? null,
          submitTarget,
          webContentsId: webContents?.id ?? null,
        })
        onSubmit(submitTarget)
      }
      return true
    } catch (error) {
      recordBenchmarkDuration('addressBar.nativeOmnibar.failed', omnibarStartedAtMs, {
        error: error instanceof Error ? error.message : String(error),
        promptId,
        webContentsId: webContents?.id ?? null,
      })
      console.error('[address-bar] native omnibar overlay failed', error)
      restorePageOnClose = false
      return false
    } finally {
      recordBenchmarkDuration('addressBar.nativeOmnibar.total', omnibarStartedAtMs, {
        promptId,
        webContentsId: webContents?.id ?? null,
      })
      unsubscribeInput()
      if (nativeOmnibarInputUnsubscribeRef.current === unsubscribeInput) {
        nativeOmnibarInputUnsubscribeRef.current = null
      }
      const releasedOwner = nativeOmnibarOwnershipRef.current.release(promptId)
      recordFocusDebug('omnibar.release', { promptId, released: Boolean(releasedOwner), restorePageOnClose })
      if (releasedOwner) {
        clearNativeSuggestState(releasedOwner.webContents)
        nativeOmnibarOpenRef.current = false
        nativeOmnibarPromptRef.current = null
        nativeKeywordModeRef.current = null
        nativeOmniboxSelectionRef.current = null
        nativeOmniboxDefaultIndexRef.current = null
        storeNativeSuggestions([])
        if (restorePageOnClose) {
          restorePageAfterNativeOmnibar(releasedOwner.webContentsId, nativeOmnibarFocusIntentRef.current)
        }
      }
    }
  }, [
    activeTabId,
    getContentViewElement,
    activateNativeOmniboxKeyword,
    addressBarDisplayValue,
    buildLocalScopedSuggestions,
    displaySubtitle,
    displayTitle,
    handleNativeOmniboxActionCommand,
    clearNativeSuggestState,
    hideNativeOmnibar,
    loadNativeSuggestions,
    isPagePopupChrome,
    openPageSearch,
    onReload,
    onSubmit,
    onSwitchToTab,
    requestNativeOmnibarUpdate,
    searchProvider,
    setNativeOmniboxSessionSelection,
    startNativeOmniboxSession,
    storeNativeSuggestions,
    suspendPageForNativeOmnibar,
    readTabs,
    restorePageAfterNativeOmnibar,
    retargetOpenBlankNewtabOmnibar,
    updateNativeOmnibarOverlay,
    updateNativeOmniboxSessionInput,
    url,
    webContents,
  ])

  const handleFocus = useCallback(async (): Promise<boolean> => {
    if (isPagePopupChrome) return false
    const focusIntent = requestBrowserFocus(activeTabId, 'address-bar')
    const openedNativeOmnibar = await handleNativeOmnibar({ selectInitialText: true, focusIntent })
    if (openedNativeOmnibar) return true
    if (!isCurrentBrowserFocusIntent(focusIntent)) return false
    const input = inputRef.current
    if (!input) return false
    input.focus({ preventScroll: true })
    input.select()
    const focused = document.activeElement === input
    recordBenchmarkEvent('addressBar.htmlFallback.focused', {
      activeTabId,
      focused,
      webContentsId: webContents?.id ?? null,
    })
    return focused
  }, [activeTabId, handleNativeOmnibar, isPagePopupChrome, webContents?.id])
  const focusActiveAddressBarStateRef = useRef({
    activeTabId,
    handleFocus,
    shortcutsEnabled,
  })
  focusActiveAddressBarStateRef.current = {
    activeTabId,
    handleFocus,
    shortcutsEnabled,
  }

  // Cmd+L is owned once by BrowserFrame and fanned out here. In split
  // mode every cell has an AddressBar, so only the active cell should
  // answer the broadcast.
  useEffect(() => {
    const handleFocusActiveAddressBar = (event: Event) => {
      const {
        activeTabId: currentActiveTabId,
        handleFocus: focusAddressBar,
        shortcutsEnabled: currentShortcutsEnabled,
      } = focusActiveAddressBarStateRef.current
      if (!currentShortcutsEnabled) return
      const targetTabId = (event as CustomEvent<{ targetTabId?: number }>).detail
        ?.targetTabId
      if (typeof targetTabId === 'number' && currentActiveTabId !== targetTabId) return
      void focusAddressBar()
    }
    window.addEventListener(FOCUS_ACTIVE_ADDRESS_BAR_EVENT, handleFocusActiveAddressBar)
    return () => {
      window.removeEventListener(FOCUS_ACTIVE_ADDRESS_BAR_EVENT, handleFocusActiveAddressBar)
    }
  }, [])

  const consumePendingAddressBarFocus = useCallback(() => {
    const {
      activeTabId: currentActiveTabId,
      handleFocus: focusAddressBar,
      shortcutsEnabled: currentShortcutsEnabled,
    } = focusActiveAddressBarStateRef.current
    if (!currentShortcutsEnabled) return
    const intent = peekAddressBarFocusIntent()
    if (!intent || intent.targetTabId !== currentActiveTabId) return
    void focusAddressBar().then((focused) => {
      if (!focused) return
      consumeAddressBarFocusIntent(currentActiveTabId, intent.requestId)
    })
  }, [])

  // The new active AddressBar may mount after the tab mutation ack. Keeping
  // one durable intent lets that mount consume focus exactly once without a
  // retry timer array or duplicate native omnibox sessions.
  useEffect(() => subscribeAddressBarFocusIntent(consumePendingAddressBarFocus), [
    consumePendingAddressBarFocus,
  ])
  useLayoutEffect(() => {
    consumePendingAddressBarFocus()
  }, [activeTabId, consumePendingAddressBarFocus, shortcutsEnabled])

  const handleBlur = useCallback(() => {
    clearNativeSuggestState()
    const intent = getBrowserFocusIntent()
    if (!nativeOmnibarOpenRef.current && intent?.target === 'address-bar' && intent.targetTabId === activeTabId) {
      requestBrowserFocus(activeTabId, 'page')
    }
  }, [activeTabId, clearNativeSuggestState])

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
      void handleFocus()
    },
    onDragStart: ({ screenX, screenY }) => {
      void window.browserShell.beginWindowDrag({ screenX, screenY })
    },
  })

  const addressBarVisuallyHovered = isHovered || bookmarkPopoverActive
  const addressBarBackgroundClass = addressBarVisuallyHovered
    ? 'bg-[var(--address-bar-hover-bg)]'
    : 'bg-transparent group-hover:bg-[var(--address-bar-hover-bg)]'

  const addressBarSurfaceStyle = useMemo<React.CSSProperties>(
    () => ADDRESS_BAR_INACTIVE_HOVER_STYLE,
    [],
  )
  const showActionIcons =
    !isPagePopupChrome
    && (alwaysShowSiteInfo ||
      addressBarVisuallyHovered ||
      siteMenuOpen ||
      splitMenuOpen ||
      Boolean(pendingPermission) ||
      pwaInstallAvailable)
  const showAddressBarFocusHint =
    !showActionIcons &&
    !isPagePopupChrome &&
    shortcutsEnabled &&
    !visibleZoomIndicator

  useAddressBarRenderCauseDiagnostics({
    url,
    displayTitle,
    displaySubtitle,
    displayPathLabel,
    displayPathLabelTrailingSlash,
    isLoading,
    pageZoomIndicator,
    onSubmit,
    webContents,
    onReload,
    pendingPermission,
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
    tabs,
    getTabs,
    activeTabId,
    splitMenuSourceTabId,
    splitMenuExcludedTabIds,
    onPopoverPreviewTab,
    onSwitchToTab,
    onSplitWithTab,
    onSplitWithNewTab,
    chromeVariant,
    shortcutsEnabled,
    isHovered,
    bookmarkPopoverActive,
    addressBarVisuallyHovered,
    siteMenuOpen,
    splitMenuOpen,
    searchProvider,
    segments,
    addressBarDisplayValue,
    addressBarSurfaceStyle,
  })

  const addressBarSurface = (
    <>
      <div
        className={`relative z-20 flex select-none items-center overflow-hidden border transition-colors ${
          isPagePopupChrome
            ? 'h-[33px] rounded-none border-transparent bg-transparent'
            : `h-[31px] rounded-[9px] ${addressBarBackgroundClass}`
        }`}
        style={addressBarSurfaceStyle}
        onPointerDown={handleSurfacePointerDown}
        // Marker so the parent BrowserTopBar gesture's tree walk
        // skips when the press starts on us — this surface owns its
        // own click-vs-drag classifier (above) and we don't want both
        // gestures racing the same `pointerdown`.
        data-no-window-drag
      >
        <LazyMotion features={domAnimation}>
          <AnimatePresence initial={false}>
            {loadingBarState.visible && (
              <m.div
                key={`loading-${loadingBarState.runId}`}
                className="pointer-events-none absolute inset-0 z-0"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ opacity: { duration: 0.12, ease: 'easeOut' } }}
              >
                <m.div
                  className="absolute inset-y-0 left-0 w-full"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: loadingBarState.progress }}
                  transition={{ scaleX: { duration: 0.28, ease: [0.2, 0, 0, 1] } }}
                  style={{
                    transformOrigin: 'left center',
                    background:
                      'linear-gradient(90deg, color-mix(in srgb, var(--profile-loader-color, var(--profile-color)) 18%, transparent) 0%, color-mix(in srgb, var(--profile-loader-color, var(--profile-color)) 24%, transparent) 72%, transparent 100%)',
                    boxShadow:
                      'inset 0 -1.5px 0 color-mix(in srgb, var(--profile-loader-color, var(--profile-color)) 36%, transparent)',
                    maskImage: 'linear-gradient(90deg, #000 0%, #000 calc(100% - 72px), transparent 100%)',
                    WebkitMaskImage:
                      'linear-gradient(90deg, #000 0%, #000 calc(100% - 72px), transparent 100%)',
                  }}
                />
              </m.div>
            )}
          </AnimatePresence>
        </LazyMotion>

        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          <LazyMotion features={domAnimation}>
            <AnimatePresence initial={false}>
              {visibleZoomIndicator ? (
                <m.div
                  key={`zoom-${visibleZoomIndicator.sequence}`}
                  className="absolute inset-0 flex items-center gap-1.5 pl-3.5 pr-28 text-[13px] font-medium leading-none text-(--theme-fg-primary)"
                  initial={{ y: ADDRESS_BAR_ROLL_OFFSET_Y_PX }}
                  animate={{ y: 0 }}
                  exit={{
                    y: -ADDRESS_BAR_ROLL_OFFSET_Y_PX,
                    transition: { duration: 0.16, ease: [0.2, 0, 0, 1] },
                  }}
                  transition={{
                    y: { duration: 0.16, ease: [0.2, 0, 0, 1] },
                  }}
                >
                  <span
                    className="flex size-[15px] items-center justify-center text-(--theme-fg-muted)"
                  >
                    <Search className="size-[15px]" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                  <span>{visibleZoomIndicator.zoomPercent}%</span>
                </m.div>
              ) : (
                <m.div
                  key="address"
                  className="absolute inset-0"
                  initial={{ y: ADDRESS_BAR_ROLL_OFFSET_Y_PX }}
                  animate={{ y: 0 }}
                  exit={{
                    y: -ADDRESS_BAR_ROLL_OFFSET_Y_PX,
                    transition: { duration: 0.16, ease: [0.2, 0, 0, 1] },
                  }}
                  transition={{
                    y: { duration: 0.16, ease: [0.2, 0, 0, 1] },
                  }}
                >
                  <StaticUrlDisplay
                    displayTitle={displayTitle}
                    displaySubtitle={displaySubtitle}
                    displayPathLabel={displayPathLabel}
                    displayPathLabelTrailingSlash={displayPathLabelTrailingSlash}
                    url={url}
                    segments={segments}
                    isHovered={addressBarVisuallyHovered}
                    variant={chromeVariant}
                  />
                </m.div>
              )}
            </AnimatePresence>
          </LazyMotion>
        </div>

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
          className={`absolute inset-0 z-0 h-full w-full select-none bg-transparent text-[13px] text-transparent outline-none placeholder:text-(--theme-fg-disabled) selection:bg-transparent transition-[padding] duration-100 ease-out ${rightPaddingClass}`}
          value={url}
          onBlur={handleBlur}
          onCopy={(event) => copyAddressBarUrl(event, url)}
          placeholder={isBlankUrl(url) ? 'Search or enter URL' : ''}
          readOnly
          tabIndex={isPagePopupChrome ? -1 : undefined}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
        />

        <div
          aria-hidden="true"
          className={`pointer-events-none absolute right-3 top-1/2 z-20 -translate-y-1/2 select-none whitespace-nowrap text-[11px] leading-4 text-(--theme-fg-disabled) transition-opacity duration-100 ease-out ${
            showAddressBarFocusHint ? 'opacity-100' : 'opacity-0'
          }`}
        >
          ⌘L to focus
        </div>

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
          {showBookmarkAction && bookmark ? (
            <BookmarkButton
              {...bookmark}
              anchorActive={shortcutsEnabled}
              onPopoverActiveChange={setBookmarkPopoverActive}
            />
          ) : null}
          {showSplitAction ? (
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
          ) : null}
          {!isPagePopupChrome && siteMenuAvailable && (
            <SiteMenuTriggerButton
              ref={siteMenuButtonRef}
              variant={chromeVariant}
              pendingPermission={pendingPermission}
              privateBrowsing={privateBrowsing}
              registerPermissionAnchor={registerPermissionAnchor}
              siteMenuOpen={siteMenuOpen}
              onClick={() => {
                void handleOpenSiteMenu()
              }}
            />
          )}
        </div>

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

export default React.memo(AddressBar)
