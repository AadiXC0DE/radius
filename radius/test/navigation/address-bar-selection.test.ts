import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readAddressBarSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/renderer/features/navigation/components/address-bar.tsx'),
    'utf8',
  )
}

function readAddressBarOverlaysSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/renderer/features/navigation/components/address-bar-overlays.tsx'),
    'utf8',
  )
}

function readOmnibarContractsSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/shared/omnibar-overlay/contracts.ts'),
    'utf8',
  )
}

function readNativeBridgeSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/main/features/navigation/native-omnibar-overlay-bridge.ts'),
    'utf8',
  )
}

function readNativeOverlaySource(): string {
  return readFileSync(
    resolve(repoRoot, 'native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm'),
    'utf8',
  )
}

function readFindInPageHookSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/renderer/features/shell/hooks/use-find-in-page-session.ts'),
    'utf8',
  )
}

function readNativeFindInPageSource(): string {
  return readFileSync(
    resolve(repoRoot, 'native/macos-find-in-page/src/find_in_page_bridge.mm'),
    'utf8',
  )
}

test('address bar loading fill advances from the left edge as a masked background layer', () => {
  const source = readAddressBarSource()

  assert.match(source, /className="pointer-events-none absolute inset-0 z-0"/)
  assert.match(source, /Math\.max\(loadingBarState\.progress, normalizedLoadProgress\)/)
  assert.match(source, /nextLoadingBarState\.progress = shouldComplete \? 1 : loadingBarState\.progress/)
  assert.match(source, /key=\{`loading-\$\{loadingBarState\.runId\}`\}/)
  assert.match(source, /LOADING_BAR_COMPLETE_HIDE_DELAY_MS/)
  assert.match(source, /transformOrigin: 'left center'/)
  assert.match(source, /animate=\{\{ scaleX: loadingBarState\.progress \}\}/)
  assert.match(source, /LOADING_BAR_MAX_LOADING_PROGRESS/)
  assert.match(source, /maskImage: 'linear-gradient\(90deg, #000 0%, #000 calc\(100% - 72px\), transparent 100%\)'/)
  assert.match(source, /WebkitMaskImage:/)
  assert.match(source, /boxShadow:\s*'inset 0 -1\.5px 0 color-mix/)
  assert.match(source, /return \{\s*\.\.\.current,\s*visible: false,\s*completing: false,\s*\}/)
  assert.doesNotMatch(source, /animate=\{\{ width:/)
  assert.doesNotMatch(source, /shouldShrinkLoadingBar/)
})

test('address bar surface stays transparent until hover', () => {
  const source = readAddressBarSource()

  assert.match(source, /'--address-bar-hover-bg': 'var\(--browser-chrome-hover-bg\)'/)
  assert.match(source, /const addressBarBackgroundClass = 'bg-transparent group-hover:bg-\[var\(--address-bar-hover-bg\)\]'/)
  assert.doesNotMatch(source, /bg-\[var\(--theme-surface-input\)\] group-hover:bg-\[var\(--address-bar-hover-bg\)\]/)
  assert.doesNotMatch(source, /backgroundColor:\s*['"]color-mix\(in srgb, var\(--theme-surface-input\)/)
})

test('address bar collapsed text reserves descender line-height', () => {
  const source = readAddressBarOverlaysSource()

  assert.match(source, /text-\[13px\] font-normal leading-\[17px\]/)
  assert.doesNotMatch(source, /text-\[13px\] font-normal leading-none/)
})

test('native omnibar input font matches collapsed address bar text size', () => {
  const addressBarOverlays = readAddressBarOverlaysSource()
  const nativeOmnibarOverlay = readNativeOverlaySource()

  assert.match(addressBarOverlays, /text-\[13px\] font-normal/)
  assert.match(nativeOmnibarOverlay, /kOmnibarInputFontSize = 13\.0;/)
  assert.match(nativeOmnibarOverlay, /self\.textField\.font = \[NSFont systemFontOfSize:kOmnibarInputFontSize weight:NSFontWeightRegular\]/)
  assert.match(nativeOmnibarOverlay, /self\.scopeLabel\.font = \[NSFont systemFontOfSize:kOmnibarInputFontSize weight:NSFontWeightRegular\]/)
  assert.doesNotMatch(nativeOmnibarOverlay, /kOmnibarInputFontSize = 15\.0;/)
})

test('native omnibar reasserts text field focus after show', () => {
  const nativeOmnibarOverlay = readNativeOverlaySource()

  assert.match(nativeOmnibarOverlay, /- \(void\)focusTextFieldAfterShow \{[\s\S]*\[self\.panel makeKeyAndOrderFront:nil\];[\s\S]*if \(!\[self\.panel makeFirstResponder:self\.textField\]\) \{[\s\S]*\[self selectInitialEditorText\];[\s\S]*\[self placeCaretAtInitialSelection\];/)
  assert.match(nativeOmnibarOverlay, /\[self focusTextFieldAfterShow\];\s*dispatch_async\(dispatch_get_main_queue\(\), \^\{\s*BSOmnibarOverlay\* strongSelf = weakSelf;[\s\S]*\[strongSelf focusTextFieldAfterShow\];\s*\}\);/)
  assert.match(nativeOmnibarOverlay, /- \(void\)windowDidResignKey:\(NSNotification\*\)notification \{[\s\S]*NSApp\.keyWindow == strongSelf\.parentWindow[\s\S]*\[strongSelf focusTextFieldAfterShow\];/)
})

test('native omnibar recommendations use the same regular 13pt typography', () => {
  const nativeOmnibarOverlay = readNativeOverlaySource()

  assert.match(nativeOmnibarOverlay, /kOmnibarSuggestionFontSize = kOmnibarInputFontSize;/)
  assert.match(nativeOmnibarOverlay, /_titleLabel\.font = \[NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular\]/)
  assert.match(nativeOmnibarOverlay, /NSFont\* titleRegularFont = \[NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular\]/)
  assert.match(nativeOmnibarOverlay, /NSFont\* titleMatchFont = titleRegularFont;/)
  assert.match(nativeOmnibarOverlay, /NSFontAttributeName: \[NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular\]/)
  assert.doesNotMatch(nativeOmnibarOverlay, /titleBoldFont/)
  assert.doesNotMatch(nativeOmnibarOverlay, /NSFontWeightSemibold/)
})

test('address bar routes focus to native omnibar instead of React editing', () => {
  const source = readAddressBarSource()

  assert.match(source, /showOmnibarOverlay/)
  assert.match(source, /selectInitialText/)
  assert.match(source, /onClick: \(\) => \{\s*void handleNativeOmnibar\(\{\s*selectInitialText: true,\s*\}\)/)
  assert.match(source, /onOmnibarOverlayInput/)
  assert.doesNotMatch(source, /initialSelectionStartForClientX/)
  assert.doesNotMatch(source, /initialPointerClientX/)
  assert.doesNotMatch(source, /selectInitialText: false/)
  assert.doesNotMatch(source, /setIsEditing\(true\)/)
  assert.doesNotMatch(source, /<SuggestionsDropdown/)
})

test('address bar keeps collapsed React input read-only because editing is native', () => {
  const source = readAddressBarSource()

  assert.match(source, /readOnly/)
  assert.doesNotMatch(source, /onChange=\{handleChange\}/)
  assert.doesNotMatch(source, /onKeyDown=\{handleKeyDown\}/)
  assert.doesNotMatch(source, /setSelectionRange/)
})

test('address bar does not portal a non-native suggestions dropdown', () => {
  const source = readAddressBarSource()

  assert.doesNotMatch(source, /createPortal/)
  assert.doesNotMatch(source, /SuggestionsDropdown/)
})

test('address bar sends up to eight WebContents omnibox suggestions to native overlay (Chrome parity)', () => {
  const source = readAddressBarSource()

  assert.match(source, /webContents\?: WebContentsHandle \| null/)
  // Chromium desktop result sets carry eight matches: the default plus seven.
  assert.match(source, /MAX_OMNIBAR_SUGGESTION_ROWS = 8/)
  assert.match(source, /maxResults: MAX_OMNIBAR_SUGGESTION_ROWS/)
  assert.match(source, /preferKeyword/)
  assert.match(source, /allowExactKeywordMatch: true/)
  assert.match(source, /waitForDone: focusType === 'zero-suggest'/)
  assert.match(source, /updateOmnibarOverlay/)
  assert.match(source, /activeSuggestRequestRef/)
  assert.match(source, /recordSelection/)
  assert.match(source, /destinationUrl/)
  assert.match(source, /responseAction === 'chat'/)
})

test('address bar keeps the empty native omnibar state suggestion-free', () => {
  const source = readAddressBarSource()

  assert.match(source, /const opensAsEmptyInput = isBlankUrl\(url\) \|\| isNewtabUrl\(url\) \|\| opensAsEmptyChatInput/)
  assert.match(source, /if \(!trimmed\) \{\s*storeNativeSuggestions\(\[\]\)\s*return \[\]\s*\}/)
  assert.match(
    source,
    /if \(!trimmedNextValue\) \{\s*storeNativeSuggestions\(\[\]\)\s*void updateNativeOmnibarOverlay\(promptId, \[\], \{\s*selection: null,\s*defaultIndex: null,\s*\}\)\s*return\s*\}/,
  )
  assert.match(source, /placeholder: opensAsEmptyInput \? '' : 'Search or enter URL'/)
})

test('chat pages open the native omnibar with empty input instead of the chat title', () => {
  const source = readAddressBarSource()

  assert.match(source, /import \{ isChatPageUrl \} from '@shared\/chat\/chat-url'/)
  assert.match(source, /const opensAsEmptyChatInput = isChatPageUrl\(url\)/)
  assert.match(source, /const rawInitialValue = opensAsEmptyInput \? '' : url/)
  assert.match(source, /const friendlyInitialValue = opensAsEmptyChatInput \? '' : addressBarDisplayValue/)
  assert.match(source, /const initialValue = friendlyInitialValue \|\| rawInitialValue/)
  assert.match(source, /const isShowingFriendlyUrlValue = Boolean\(friendlyInitialValue && friendlyInitialValue !== rawInitialValue\)/)
})

test('address bar keeps a typed search fallback while native suggestions load', () => {
  const source = readAddressBarSource()

  assert.match(source, /lastSearchDescriptionRef/)
  assert.match(source, /typed-search/)
  assert.match(source, /lastNativeOverlayPayloadSignatureRef/)
  assert.match(source, /overlayPayloadSignature/)
  assert.match(source, /fallbackSearchSuggestion/)
  assert.match(source, /suggestions\.length > 0/)
  assert.match(source, /dedupeSearchSuggestions\(suggestions\)/)
  assert.match(source, /fallbackSearchSuggestion\(\)/)
  assert.match(source, /preventInlineAutocomplete: event\.preventInlineAutocomplete === true/)
  assert.doesNotMatch(source, /shouldReplaceWithTypedPrimer/)
})

test('address bar drains queued native input before executing search submit', () => {
  const source = readAddressBarSource()
  const nativeOverlay = readNativeOverlaySource()

  assert.match(source, /function waitForQueuedOmnibarInputEvents/)
  assert.match(source, /await waitForQueuedOmnibarInputEvents\(\)/)
  assert.match(source, /latestSubmittedInput = latestOmnibarInputRef\.current\.trim\(\)/)
  assert.match(source, /shouldPreferLatestOmnibarInputForSearchSubmission/)
  assert.match(source, /selectedNativeSuggestion = \{ suggestion: undefined, index: -1 \}/)
  assert.match(source, /extractSearchTermsFromUrl\(params\.submittedValue\)/)
  assert.match(source, /isLikelyStalePrefix\(candidate, latestInput\)/)
  assert.match(nativeOverlay, /ShouldSubmitCurrentValueInsteadOfSearchSuggestion/)
  assert.match(nativeOverlay, /IsLikelyStaleOmnibarPrefix\(candidate, currentValue\)/)
  assert.match(nativeOverlay, /!ShouldSubmitCurrentValueInsteadOfSearchSuggestion\(suggestion, value, target\)/)
})

test('address bar can consume streaming native omnibox session batches', () => {
  const source = readAddressBarSource()

  assert.match(source, /startSession\?:/)
  assert.match(source, /updateSessionInput\?:/)
  assert.match(source, /onResultChanged\?:/)
  assert.match(source, /stopSession\?:/)
  assert.match(source, /closeSession\?:/)
  assert.match(source, /startNativeOmniboxSession/)
  assert.match(source, /nativeOmniboxSessionStartingPromptRef/)
  assert.match(source, /usesStreamingOmniboxSession/)
  assert.match(source, /address-bar\.session\.result/)
  assert.match(source, /preserveNativeAuthority: true/)
  assert.match(source, /overlaySelectionFromSessionResult\(event\.result\.selection, next\)/)
  assert.match(source, /defaultIndexFromSessionResult\(event\.result\.defaultIndex\)/)
  assert.match(source, /startNativeOmniboxSession\(promptId, nextValue\)/)
  assert.match(source, /!usesStreamingOmniboxSession/)
})

test('address bar does not synthesize typed-search fallback in native session path', () => {
  const source = readAddressBarSource()
  const suggestionsBlock = source.slice(
    source.indexOf('const suggestions = currentPageSuggestions.length > 0'),
    source.indexOf('storeNativeSuggestions(suggestions)', source.indexOf('const suggestions = currentPageSuggestions.length > 0')),
  )
  const inputHandlerBlock = source.slice(
    source.indexOf("if (updateNativeOmniboxSessionInput(nextValue"),
    source.indexOf('const fallbackSuggestions = applyKeywordScopePrimer', source.indexOf("if (updateNativeOmniboxSessionInput(nextValue")),
  )

  assert.match(suggestionsBlock, /canUseStreamingOmniboxSession\s*\?\s*\[\]/)
  assert.match(inputHandlerBlock, /if \(updateNativeOmniboxSessionInput\(nextValue/)
  assert.match(inputHandlerBlock, /if \(startNativeOmniboxSession\(promptId, nextValue\)\)/)
  assert.doesNotMatch(inputHandlerBlock, /buildTypedSearchFallback/)
})

test('address bar forwards rich native omnibox metadata and opens selected rows natively', () => {
  const source = readAddressBarSource()

  assert.match(source, /provider\?: string/)
  assert.match(source, /providerDone\?: boolean/)
  assert.match(source, /fromPrevious\?: boolean/)
  assert.match(source, /session\?: OmnibarSuggestionSessionState/)
  assert.match(source, /hasTabMatch\?: boolean/)
  assert.match(source, /pedalId\?: number/)
  assert.match(source, /tabSwitchConfirmed/)
  assert.match(source, /provider: item\.provider/)
  assert.match(source, /providerDone: item\.providerDone/)
  assert.match(source, /fromPrevious: item\.fromPrevious/)
  assert.match(source, /session: item\.session/)
  assert.match(source, /hasTabMatch: item\.hasTabMatch/)
  assert.match(source, /pedalId: item\.pedalId/)
  assert.match(source, /affordance,/)
  assert.match(source, /response\.selectedSuggestion\?\.tabSwitchConfirmed === true/)
  assert.match(source, /omnibox\.openSelection\(selectionPayload\)/)
})

test('address bar routes Radius Chrome-WebUI aliases through renderer navigation', () => {
  const source = readAddressBarSource()

  assert.match(
    source,
    /const selectedSuggestionAliasTarget = selectedSuggestion\?\.url[\s\S]*?resolveInternalPageAlias\(selectedSuggestion\.url\)/,
    'selected native suggestions should compute the real load target for user-facing Radius aliases',
  )
  assert.match(
    source,
    /selectedSuggestionAliasTarget !== selectedSuggestion\.url/,
    'renderer navigation should be required when the display URL differs from the load target',
  )
  assert.match(
    source,
    /omnibox\?\.openSelection &&[\s\S]*?!selectedSuggestionNeedsRendererNavigation/,
    'native openSelection should not open radius:// aliases that must load as chrome:// URLs',
  )
  assert.match(
    source,
    /selectedSuggestionNeedsRendererNavigation[\s\S]*\? selectedSuggestionAliasTarget[\s\S]*: selectedSuggestion\.url/,
    'fallback submit should pass the resolved load target when native opening is bypassed',
  )
})

test('address bar filters entity suggestions before showing native rows', () => {
  const source = readAddressBarSource()

  assert.match(source, /function isEntitySuggestion/)
  assert.match(source, /const NATIVE_OMNIBOX_RESULT_BATCH_SIZE = 12/)
  assert.match(source, /function selectVisibleNativeSuggestions/)
  assert.match(source, /shouldPreferTailSearchSuggestions\(input\)/)
  assert.match(source, /\.filter\(\(item\) => !isEntitySuggestion\(item\)\)/)
  assert.match(source, /\.slice\(0, MAX_OMNIBAR_SUGGESTION_ROWS\)/)
  assert.match(source, /maxResults: NATIVE_OMNIBOX_RESULT_BATCH_SIZE/)
})

test('address bar renders generic search rows with the active Radius search provider', () => {
  const source = readAddressBarSource()

  assert.match(source, /function isGenericSearchSuggestion/)
  assert.match(source, /function formatTailSuggestionTitle/)
  assert.match(source, /function isTailSearchSuggestion/)
  assert.match(source, /item\.type === 'search-suggest-tail'/)
  assert.match(source, /tailSuggestions\.slice/)
  assert.match(source, /`\.\.\. \$\{contents\}`/)
  assert.match(source, /function isHttpWebsiteUrl/)
  assert.match(source, /getBuiltInSearchProviderForSearchUrl/)
  assert.match(source, /extractSearchTermsFromUrl/)
  assert.match(
    source,
    /const destinationUrl = preserveNativeAuthority[\s\S]*?\? item\.destinationUrl[\s\S]*?: isGenericSearch[\s\S]*?\? normalizeAddressBarInput\(searchText, isValidAddressBarUrl, \{ searchProvider \}\)/,
  )
  assert.match(source, /normalizeAddressBarInput\(searchText, isValidAddressBarUrl, \{ searchProvider \}\)/)
  assert.match(source, /const searchSuggestionHasWebsiteFavicon =/)
  assert.match(source, /isValidAddressBarUrl\(searchText\)/)
  assert.match(source, /!isGenericSearch && isHttpWebsiteUrl\(destinationUrl\)/)
  assert.match(source, /\$\{searchProvider\.name\} Search/)
  assert.match(source, /requestId: preserveNativeAuthority \|\| !isGenericSearch \? result\.requestId : undefined/)
})

test('address bar resolves page suggestion favicons from native saved favicon storage', () => {
  const source = readAddressBarSource()

  assert.match(source, /ensureSavedPageFaviconDataUri/)
  assert.match(source, /getFaviconForPageUrl\?:/)
  assert.match(source, /const shouldUseSavedPageFavicon =/)
  assert.match(source, /getCachedFaviconDataUri\(destinationUrl\)/)
  assert.match(source, /ensureSavedPageFaviconDataUri\(destinationUrl, capableWebContents\)/)
  assert.doesNotMatch(source, /\/favicon\.ico/)
})

test('address bar renders search-engine history urls as search suggestions', () => {
  const source = readAddressBarSource()

  assert.match(source, /function dedupeSearchSuggestions/)
  assert.match(source, /function searchSuggestionKey/)
  assert.match(source, /const searchHistoryProvider = getBuiltInSearchProviderForSearchUrl\(destinationUrl\)/)
  assert.match(source, /const searchHistoryText = extractSearchTermsFromUrl\(destinationUrl\)/)
  assert.match(source, /const isSearchEngineHistorySuggestion = Boolean/)
  assert.match(source, /isSearchEngineHistorySuggestion\s*\?\s*searchHistoryText \|\| destinationUrl/)
  assert.match(source, /isSearchEngineHistorySuggestion\s*\?\s*`\$\{searchHistoryProvider\?\.name \?\? searchProvider\.name\} Search`/)
  assert.match(source, /type: isSearchEngineHistorySuggestion \? 'search-history' : item\.type/)
  assert.match(source, /dedupeSearchSuggestions\(suggestions\)/)
})

test('address bar shortens page suggestion subtitles to the site label', () => {
  const source = readAddressBarSource()

  assert.match(source, /function formatSuggestionUrlSnippet/)
  assert.match(source, /parsed\.hostname\.replace\(\//)
  assert.match(source, /isPageLike\s*\?\s*formatSuggestionUrlSnippet\(destinationUrl\)/)
  assert.match(source, /url: destinationUrl/)
})

test('address bar supports native keyword activation and deletion events', () => {
  const source = readAddressBarSource()

  assert.match(source, /keywordSpaceTriggeringEnabledRef/)
  assert.match(source, /nativeKeywordModeRef/)
  assert.match(source, /keywordModePrefixForValue/)
  assert.match(source, /KEYWORD_SCOPE_PLACEHOLDER = 'Enter a word or two'/)
  assert.match(source, /applyKeywordScopePrimer/)
  assert.match(source, /keyword-scope-placeholder/)
  assert.match(source, /overlayScopeForKeywordMode/)
  assert.match(source, /options\.preventInlineAutocomplete === true \|\| Boolean\(keywordModeEntryMethod\)/)
  assert.match(source, /event\.keywordHintActivated/)
  assert.match(source, /keywordModeEntryMethod/)
  assert.match(source, /nativeLineIndex/)
  assert.match(source, /event\.type === 'delete-suggestion'/)
  assert.match(source, /deleteSuggestion\?: \(deletion:/)
  assert.match(source, /matchId: selectedSuggestion\.id/)
  assert.match(source, /const hasStreamingSession = Boolean\(nativeOmniboxSessionIdRef\.current\)/)
  assert.match(source, /const nextSuggestions = remaining\.length > 0[\s\S]*?\? remaining[\s\S]*?: hasStreamingSession[\s\S]*?\? \[\][\s\S]*?: buildTypedSearchFallback/)
  assert.match(source, /index: selectedSuggestion\.nativeLineIndex \?\? selectedSuggestion\.index/)
})

test('address bar handles tabs and page keyword scopes locally', () => {
  const source = readAddressBarSource()
  const contracts = readOmnibarContractsSource()

  assert.match(source, /buildLocalOmnibarScopeSuggestions/)
  assert.match(source, /parseLocalOmnibarScopeInput/)
  assert.match(source, /localKeywordModeLabel/)
  assert.match(source, /buildLocalScopedSuggestions\(promptId, nextValue\)/)
  assert.match(source, /selectedSuggestion\?\.type === 'page-search'/)
  assert.match(source, /openPageSearch\(localSubmissionScope\.query\)/)
  assert.match(source, /localTabFallback/)
  assert.match(source, /nativeSuggestionsRef\.current\.find\(\(suggestion\) => isOpenTabSuggestion\(suggestion\)\)/)
  assert.match(source, /const openTabCandidate = findOpenTabSuggestionTarget/)
  assert.match(source, /const openTabTarget = response\.selectedSuggestion\?\.tabSwitchConfirmed === true/)
  assert.match(source, /new CustomEvent\(FIND_COMMAND_EVENT/)
  assert.match(contracts, /tabId\?: number/)
})

test('local omnibar scope helpers build native tabs and page suggestions without chromium providers', () => {
  const source = readFileSync(
    resolve(repoRoot, 'src/renderer/features/navigation/lib/omnibar-suggestions.ts'),
    'utf8',
  )

  assert.match(source, /export type LocalOmnibarScopeKind = 'tabs' \| 'page'/)
  assert.match(source, /parseLocalOmnibarScopeInput/)
  assert.match(source, /buildLocalOmnibarScopeSuggestions/)
  assert.match(source, /type: 'page-search'/)
  assert.match(source, /type: 'tab-switch'/)
  assert.match(source, /hasTabMatch: true/)
  assert.match(source, /actionHints: \['Switch to this tab'\]/)
  assert.match(source, /allowedToBeDefaultMatch: false/)
  assert.match(source, /getCachedFaviconDataUri\(rawFavicon\)/)
  assert.doesNotMatch(source, /ensureFaviconDataUri/)
})

test('find-in-page command events can open native page search with an initial query', () => {
  const source = readFindInPageHookSource()
  const eventSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/shell/lib/find-in-page-result.ts'),
    'utf8',
  )
  const nativeSource = readNativeFindInPageSource()

  assert.match(eventSource, /export type FindCommandEventDetail/)
  assert.match(eventSource, /query\?: string/)
  assert.match(eventSource, /activeOrdinal\?: number/)
  assert.match(eventSource, /firstNonNegativeFiniteNumber/)
  assert.match(eventSource, /getFoundInPageFinalUpdate/)
  assert.match(source, /CustomEvent<FindCommandEventDetail>/)
  assert.match(source, /const requestedQuery = detail\?\.query\?\.trim\(\) \?\? ''/)
  assert.match(source, /findSearchTextRef\.current = requestedQuery/)
  assert.match(source, /runFindInPage\(requestedQuery, \{ forward: true, findNext: false \}\)/)
  assert.match(source, /PENDING_FIND_SESSION_ID/)
  assert.match(source, /currentFindSessionIdRef/)
  assert.match(source, /findableWebContents\.find\.next\?\.\(query, \{ forward \}\)/)
  assert.match(source, /result\.activeOrdinal/)
  assert.match(source, /stopFindInPage\('keepSelection'\)/)
  assert.match(nativeSource, /matchCount:-1 active:-1/)
  assert.match(nativeSource, /hasKnownResult/)
})

test('omnibar shared and bridge contracts preserve native selected-suggestion event data', () => {
  const contracts = readOmnibarContractsSource()
  const bridge = readNativeBridgeSource()
  const nativeOverlay = readNativeOverlaySource()

  assert.match(contracts, /OmnibarSuggestionSessionState/)
  assert.match(contracts, /provider\?: string/)
  assert.match(contracts, /contentsPrefix\?: string/)
  assert.match(contracts, /OmnibarOverlayScope/)
  assert.match(contracts, /scope\?: OmnibarOverlayScope \| null/)
  assert.match(contracts, /OmnibarOverlaySelection/)
  assert.match(contracts, /selection\?: OmnibarOverlaySelection \| null/)
  assert.match(contracts, /defaultIndex\?: number \| null/)
  assert.match(contracts, /nativeLineIndex\?: number/)
  assert.match(contracts, /tabSwitchConfirmed\?: boolean/)
  assert.match(contracts, /keywordHintActivated\?: boolean/)
  assert.match(contracts, /preventInlineAutocomplete\?: boolean/)
  assert.match(bridge, /parseNativeOmnibarOverlayInputEvent/)
  assert.match(bridge, /nativeLineIndex !== undefined \? \{ nativeLineIndex \} : \{\}/)
  assert.match(bridge, /candidate\.tabSwitchConfirmed === true/)
  assert.match(bridge, /keywordHintActivated: parsed\.keywordHintActivated === true/)
  assert.match(bridge, /preventInlineAutocomplete: parsed\.preventInlineAutocomplete === true/)
  assert.match(nativeOverlay, /SelectedSuggestionPayload/)
  assert.match(nativeOverlay, /updateScopeFromPayload/)
  assert.match(nativeOverlay, /scopeLabelFromSuggestion/)
  assert.match(nativeOverlay, /applyInlineAutocompletionIfAvailable/)
  assert.match(nativeOverlay, /inlineAutocompletionRange/)
  assert.match(nativeOverlay, /NSMakeRange\(typedDisplay\.length,\s*display\.length - typedDisplay\.length\)/)
  assert.match(nativeOverlay, /editorDisplayValueExcludingInlineAutocompletion/)
  assert.match(nativeOverlay, /restoreInlineAutocompletionFromPreviousDisplay/)
  assert.match(nativeOverlay, /applyInlineAutocompletionDisplay/)
  assert.match(nativeOverlay, /preserveInlineAutocompletionThroughPrimerSuggestionsForTypedDisplay/)
  assert.match(nativeOverlay, /suggestionsAreInlineAutocompletionPrimersOnly/)
  assert.match(nativeOverlay, /defaultSelectedSuggestionIndexForSuggestions/)
  assert.match(nativeOverlay, /SuggestionStableIdentity/)
  assert.match(nativeOverlay, /updateSuggestions:\(NSArray\*\)suggestions\s+selection:\(NSDictionary\*\)selection\s+defaultIndex:\(NSNumber\*\)defaultIndex/)
  assert.match(nativeOverlay, /self\.hasNativeSelectionMetadata = hasNativeSelection \|\| hasNativeDefault/)
  assert.match(nativeOverlay, /SuggestionIndexForMatchId\(normalized, matchId\)/)
  assert.match(nativeOverlay, /BoundedSuggestionIndex\(\[defaultIndex integerValue\], normalized\)/)
  assert.match(nativeOverlay, /selectedRangeMatchesInlineAutocompletion/)
  assert.match(nativeOverlay, /selectionHighlightVisible/)
  assert.match(nativeOverlay, /confirmSelectedTabSwitchIfAvailable/)
  assert.match(nativeOverlay, /IsOpenTabSuggestion/)
  assert.match(nativeOverlay, /tabSwitchConfirmed/)
  assert.match(nativeOverlay, /tabSwitchActionConfirmed/)
  assert.match(nativeOverlay, /deleteToBeginningOfLineFromInlineAutocompletionIfNeeded/)
  assert.match(nativeOverlay, /deleteWordBackwardFromInlineAutocompletionIfNeeded/)
  assert.match(nativeOverlay, /wordBackwardDeletionLocationForDisplayValue:/)
  assert.match(nativeOverlay, /selectInitialTextOnShow/)
  assert.match(nativeOverlay, /scrollRangeToVisible:NSMakeRange\(location, 0\)/)
  assert.match(nativeOverlay, /typedPrefix:/)
  assert.match(nativeOverlay, /titleMatchFont/)
  assert.match(nativeOverlay, /KeywordShortcutSymbolName/)
  assert.match(nativeOverlay, /@"@bookmark"/)
  assert.match(nativeOverlay, /@"clock\.arrow\.circlepath"/)
  assert.match(nativeOverlay, /@"rectangle\.stack"/)
  assert.match(nativeOverlay, /@"doc\.text\.magnifyingglass"/)
  assert.match(nativeOverlay, /refreshVisibleSuggestionRows/)
  assert.match(nativeOverlay, /scheduleResizeForSuggestionCount/)
  assert.match(nativeOverlay, /scheduledTimerWithTimeInterval:0\.14/)
  assert.match(nativeOverlay, /SerializeDeleteSuggestionEvent/)
  assert.match(nativeOverlay, /dict\[@"keywordHintActivated"\] = @YES/)
  assert.match(nativeOverlay, /dict\[@"preventInlineAutocomplete"\] = @YES/)
})

test('address bar hides the native omnibar when the active tab changes', () => {
  const source = readAddressBarSource()

  assert.match(source, /nativeOmnibarOwnershipRef\.current\.matchesTarget\(\s*activeTabId,\s*webContents\?\.id \?\? null,/)
  assert.match(source, /hideNativeOmnibar\('active-tab-change'\)/)
  assert.match(source, /hideOmnibarOverlay\(\{ promptId \}\)/)
})
