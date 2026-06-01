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

test('address bar routes focus to native omnibar instead of React editing', () => {
  const source = readAddressBarSource()

  assert.match(source, /showOmnibarOverlay/)
  assert.match(source, /onOmnibarOverlayInput/)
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

test('address bar sends up to six WebContents omnibox suggestions to native overlay', () => {
  const source = readAddressBarSource()

  assert.match(source, /webContents\?: WebContentsHandle \| null/)
  assert.match(source, /MAX_OMNIBAR_SUGGESTION_ROWS = 6/)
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

  assert.match(source, /const opensAsEmptyInput = isBlankUrl\(url\) \|\| url\.startsWith\('browser-shell:\/\/newtab'\)/)
  assert.match(source, /if \(!trimmed\) \{\s*storeNativeSuggestions\(\[\]\)\s*return \[\]\s*\}/)
  assert.match(source, /if \(!trimmedNextValue\) \{\s*storeNativeSuggestions\(\[\]\)\s*void window\.browserShell\.updateOmnibarOverlay\(\{\s*promptId,\s*suggestions: \[\],\s*\}\)\s*return\s*\}/)
  assert.match(source, /placeholder: opensAsEmptyInput \? '' : 'Search or enter URL'/)
})

test('address bar keeps a typed search fallback while native suggestions load', () => {
  const source = readAddressBarSource()

  assert.match(source, /lastSearchDescriptionRef/)
  assert.match(source, /typed-search/)
  assert.match(source, /fallbackSearchSuggestion/)
  assert.match(source, /suggestions\.length > 0/)
  assert.match(source, /dedupeSearchSuggestions\(suggestions\)/)
  assert.match(source, /fallbackSearchSuggestion\(\)/)
  assert.match(source, /preventInlineAutocomplete: event\.preventInlineAutocomplete === true/)
})

test('address bar forwards rich native omnibox metadata and opens selected rows natively', () => {
  const source = readAddressBarSource()

  assert.match(source, /provider\?: string/)
  assert.match(source, /providerDone\?: boolean/)
  assert.match(source, /fromPrevious\?: boolean/)
  assert.match(source, /session\?: OmnibarSuggestionSessionState/)
  assert.match(source, /hasTabMatch\?: boolean/)
  assert.match(source, /pedalId\?: number/)
  assert.match(source, /provider: item\.provider/)
  assert.match(source, /providerDone: item\.providerDone/)
  assert.match(source, /fromPrevious: item\.fromPrevious/)
  assert.match(source, /session: item\.session/)
  assert.match(source, /hasTabMatch: item\.hasTabMatch/)
  assert.match(source, /pedalId: item\.pedalId/)
  assert.match(source, /affordance,/)
  assert.match(source, /omnibox\.openSelection\(selectionPayload\)/)
})

test('address bar filters entity suggestions before showing native rows', () => {
  const source = readAddressBarSource()

  assert.match(source, /function isEntitySuggestion/)
  assert.match(source, /\.filter\(\(item\) => !isEntitySuggestion\(item\)\)/)
  assert.match(source, /\.slice\(0, MAX_OMNIBAR_SUGGESTION_ROWS\)/)
})

test('address bar renders generic search rows with the active Sol search provider', () => {
  const source = readAddressBarSource()

  assert.match(source, /function isGenericSearchSuggestion/)
  assert.match(source, /function isHttpWebsiteUrl/)
  assert.match(source, /getBuiltInSearchProviderForSearchUrl/)
  assert.match(source, /extractSearchTermsFromUrl/)
  assert.match(source, /const destinationUrl = isGenericSearch/)
  assert.match(source, /normalizeAddressBarInput\(searchText, isValidAddressBarUrl, \{ searchProvider \}\)/)
  assert.match(source, /const searchSuggestionHasWebsiteFavicon =/)
  assert.match(source, /isValidAddressBarUrl\(searchText\)/)
  assert.match(source, /!isGenericSearch && isHttpWebsiteUrl\(destinationUrl\)/)
  assert.match(source, /\$\{searchProvider\.name\} Search/)
  assert.match(source, /requestId: isGenericSearch \? undefined : result\.requestId/)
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
  assert.match(source, /event\.keywordHintActivated/)
  assert.match(source, /keywordModeEntryMethod/)
  assert.match(source, /event\.type === 'delete-suggestion'/)
  assert.match(source, /deleteSuggestion\?: \(deletion:/)
  assert.match(source, /matchId: selectedSuggestion\.id/)
})

test('omnibar shared and bridge contracts preserve native selected-suggestion event data', () => {
  const contracts = readOmnibarContractsSource()
  const bridge = readNativeBridgeSource()
  const nativeOverlay = readNativeOverlaySource()

  assert.match(contracts, /OmnibarSuggestionSessionState/)
  assert.match(contracts, /provider\?: string/)
  assert.match(contracts, /keywordHintActivated\?: boolean/)
  assert.match(contracts, /preventInlineAutocomplete\?: boolean/)
  assert.match(bridge, /parseNativeOmnibarOverlayInputEvent/)
  assert.match(bridge, /keywordHintActivated: parsed\.keywordHintActivated === true/)
  assert.match(bridge, /preventInlineAutocomplete: parsed\.preventInlineAutocomplete === true/)
  assert.match(nativeOverlay, /SelectedSuggestionPayload/)
  assert.match(nativeOverlay, /SerializeDeleteSuggestionEvent/)
  assert.match(nativeOverlay, /dict\[@"keywordHintActivated"\] = @YES/)
  assert.match(nativeOverlay, /dict\[@"preventInlineAutocomplete"\] = @YES/)
})

test('address bar hides the native omnibar when the active tab changes', () => {
  const source = readAddressBarSource()

  assert.match(source, /previousActiveTabIdRef/)
  assert.match(source, /hideNativeOmnibar\('active-tab-change'\)/)
  assert.match(source, /hideOmnibarOverlay\(\{ promptId \}\)/)
})
