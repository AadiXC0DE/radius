import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readMainOmnibarOverlaySource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/main/features/navigation/omnibar-overlay.ts'),
    'utf8',
  )
}

function readContractsSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/shared/omnibar-overlay/contracts.ts'),
    'utf8',
  )
}

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('native omnibar overlay width is capped by the window, not a fixed 1200px max', () => {
  const source = readMainOmnibarOverlaySource()

  assert.match(source, /function sanitizeRequest\(\s*request: OmnibarOverlayShowRequest,\s*maxAnchorWidth = 4096,/)
  assert.match(source, /const maxWidth = Number\.isFinite\(maxAnchorWidth\)/)
  assert.match(source, /Math\.min\(maxWidth, Math\.round\(anchor\.width\)\)/)
  assert.match(source, /sanitizeRequest\(\s*rawRequest,\s*sourceWindow\.getContentBounds\(\)\.width,/)
  assert.match(source, /selectInitialText: request\?\.selectInitialText === false \? false : true/)
  assert.match(source, /initialSelectionStart:/)
  assert.doesNotMatch(source, /Math\.min\(1200, Math\.round\(anchor\.width\)\)/)
})

test('native omnibar overlay update payload carries selection and default metadata', () => {
  const source = readMainOmnibarOverlaySource()
  const contracts = readContractsSource()

  assert.match(contracts, /export interface OmnibarOverlaySelection/)
  assert.match(contracts, /state: 'normal' \| 'keyword' \| 'action'/)
  assert.match(contracts, /selection\?: OmnibarOverlaySelection \| null/)
  assert.match(contracts, /defaultIndex\?: number \| null/)
  assert.match(source, /function sanitizeSelection\(rawSelection: unknown\): OmnibarOverlaySelection \| null/)
  assert.match(source, /function sanitizeDefaultIndex\(rawDefaultIndex: unknown\): number \| null/)
  assert.match(source, /const selection = sanitizeSelection\(request\?\.selection\)/)
  assert.match(source, /const defaultIndex = sanitizeDefaultIndex\(request\?\.defaultIndex\)/)
  assert.match(source, /selection,\s*defaultIndex,/)
})

test('native omnibar overlay can submit extension actions and visible deletion affordances', () => {
  const contracts = readContractsSource()
  const nativeBridge = readSource(
    'src/main/features/navigation/native-omnibar-overlay-bridge.ts',
  )
  const addressBar = readSource(
    'src/renderer/features/navigation/components/address-bar.tsx',
  )
  const nativeOverlay = readSource(
    'native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm',
  )
  const mainIndex = readSource('src/main/index.ts')
  const tabSwitcher = readSource('src/main/features/tabs/tab-switcher.ts')

  assert.match(contracts, /export interface OmnibarOverlaySelectedSuggestion \{[\s\S]*?actionIndex\?: number/)
  assert.match(contracts, /tabSwitchConfirmed\?: boolean/)
  assert.match(nativeBridge, /typeof candidate\.actionIndex === 'number'/)
  assert.match(nativeBridge, /candidate\.tabSwitchConfirmed === true/)
  assert.match(nativeBridge, /\.\.\.\(actionIndex !== undefined \? \{ actionIndex \} : \{\}\)/)
  assert.match(nativeBridge, /\.\.\.\(tabSwitchConfirmed \? \{ tabSwitchConfirmed \} : \{\}\)/)
  assert.match(addressBar, /const selectedActionIndex = response\.selectedSuggestion\?\.actionIndex/)
  assert.match(addressBar, /response\.selectedSuggestion\?\.tabSwitchConfirmed === true/)
  assert.match(addressBar, /selectedActionIndex !== undefined && selectionPayload/)
  assert.match(addressBar, /omnibox\.executeAction\(\{\n\s+\.\.\.selectionPayload,\n\s+actionIndex: selectedActionIndex,/)
  assert.match(nativeOverlay, /@property\(nonatomic, copy\) void \(\^onActionClick\)\(NSInteger actionIndex\)/)
  assert.match(nativeOverlay, /@property\(nonatomic, copy\) void \(\^onDeleteClick\)\(void\)/)
  assert.match(nativeOverlay, /actionSuggestion\[@"actionIndex"\] = @\(actionIndex\)/)
  assert.match(nativeOverlay, /actionSuggestion\[@"tabSwitchConfirmed"\] = @YES/)
  assert.match(nativeOverlay, /payload\[@"actionIndex"\] = @\(\[actionIndex integerValue\]\)/)
  assert.match(nativeOverlay, /payload\[@"tabSwitchConfirmed"\] = @YES/)
  assert.match(nativeOverlay, /_deleteButton\.action = @selector\(omnibarDeleteButtonPressed:\)/)
  assert.match(mainIndex, /ExperimentalOmniboxLabs/)
  assert.match(tabSwitcher, /parsed\.protocol === 'chrome-extension:'/)
  assert.match(tabSwitcher, /nativeImage\.createFromBuffer\(buffer\)/)
})

test('native omnibar keyword scope label refreshes from active keyword-mode results', () => {
  const addressBar = readSource(
    'src/renderer/features/navigation/components/address-bar.tsx',
  )
  const nativeOverlay = readSource(
    'native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm',
  )

  assert.match(addressBar, /function isExtensionOmniboxSuggestion/)
  assert.match(addressBar, /function keywordHintMatchesValue/)
  assert.match(addressBar, /suggestion\.fillIntoEdit === value && normalizedKeyword === normalizedPrefix/)
  assert.doesNotMatch(addressBar, /suggestion\.fillIntoEdit && suggestion\.fillIntoEdit === value\) return true/)
  assert.match(addressBar, /const chosen = candidates\.find\(isExtensionOmniboxSuggestion\) \?\? candidates\[0\] \?\? null/)
  assert.match(addressBar, /logOmniboxKeywordDebug\('address-bar\.keyword-hint-candidates'/)
  assert.match(addressBar, /function shouldProbeNativeSpaceKeywordMode/)
  assert.match(addressBar, /function keywordModeSuggestionMatchesPrefix/)
  assert.match(addressBar, /function keywordModeSuggestionForPrefix/)
  assert.match(addressBar, /candidate\.type !== 'keyword-scope-placeholder'/)
  assert.match(addressBar, /candidates\.find\(isExtensionOmniboxSuggestion\) \?\? candidates\[0\] \?\? null/)
  assert.match(addressBar, /const nativeKeywordModeSuggestion = shouldProbeNativeSpaceKeywordMode\(value\)/)
  assert.match(addressBar, /label: keywordScopeLabelForSuggestion\(nativeKeywordModeSuggestion\)/)
  assert.match(addressBar, /function extensionOmniboxScopeLabelForSuggestion/)
  assert.match(addressBar, /if \(extensionLabel\) return extensionLabel/)
  assert.match(addressBar, /const titleSearchTarget = suggestion\.title\n\s+\.match\(\/\^Search/)
  assert.match(addressBar, /extensionLabel \|\|\n\s+suggestion\.keywordPlaceholder/)
  assert.match(addressBar, /const keywordLabel = isExtensionOmniboxItem\n\s+\? item\.description \|\| item\.keywordPlaceholder \|\| item\.keyword/)
  assert.match(addressBar, /const refreshNativeKeywordModeLabelFromSuggestions = useCallback/)
  assert.match(addressBar, /const adoptNativeKeywordModeFromSuggestions = useCallback/)
  assert.match(addressBar, /const syncNativeKeywordModeFromSuggestions = useCallback/)
  assert.match(addressBar, /keywordScopeLabelForSuggestion\(suggestion\)/)
  assert.match(addressBar, /nativeKeywordModeRef\.current = \{\n\s+\.\.\.keywordMode,\n\s+label,/)
  assert.match(addressBar, /const shouldProbeSpaceKeyword =/)
  assert.match(addressBar, /shouldProbeNativeSpaceKeywordMode\(input\)/)
  assert.match(addressBar, /shouldProbeSpaceKeyword \? 'space-at-end' : undefined/)
  assert.match(addressBar, /let finalSuggestions = await mapNativeSuggestionResult/)
  assert.match(addressBar, /finalSuggestions = syncNativeKeywordModeFromSuggestions\(input, promptId, finalSuggestions\)/)
  assert.match(addressBar, /next = syncNativeKeywordModeFromSuggestions\(resultInput, promptId, next\)/)
  assert.match(nativeOverlay, /- \(BOOL\)isExtensionOmniboxSuggestion:/)
  assert.match(nativeOverlay, /if \(extensionSubject\.length > 0\) return extensionSubject;/)
  assert.match(nativeOverlay, /- \(NSString\*\)scopeSubjectFromSearchTitle:/)
  assert.match(nativeOverlay, /- \(NSDictionary\*\)keywordHintSuggestionForActivation/)
  assert.match(nativeOverlay, /\[self isExtensionOmniboxSuggestion:candidate\]\) return candidate/)
})
