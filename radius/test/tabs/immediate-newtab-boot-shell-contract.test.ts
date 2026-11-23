import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { electronSourceTest as test } from '../helpers/electron-source'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')
const electronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function readWorkspaceFile(path: string): string {
  const electronWorkspacePrefix = 'electron-dev/src/'
  if (electronSourceRoot && path.startsWith(electronWorkspacePrefix)) {
    return readFileSync(resolve(electronSourceRoot, path.slice(electronWorkspacePrefix.length)), 'utf8')
  }
  return readFileSync(resolve(workspaceRoot, path), 'utf8')
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

// ---------------------------------------------------------------------------
// 1. Active newtab creates happen at the real URL immediately — the 160ms
//    deferred-materialize complex is gone from every ACTIVE create path.
// ---------------------------------------------------------------------------

test('main-process Cmd+T creates tabs at the real newtab URL with no deferred materialize', () => {
  const source = readRepoFile('src/main/index.ts')
  const singleCreate = sliceBetween(
    source,
    'function createNativeBlankBrowserTab(',
    'function createNativeBlankBrowserTabs(',
  )
  const burstCreate = sliceBetween(
    source,
    'function createNativeBlankBrowserTabs(',
    'function dispatchNewTabShortcutFallback',
  )

  // The deferral constant and the about:blank+stamp birth are deleted.
  assert.doesNotMatch(source, /DEFERRED_NEWTAB_MATERIALIZE_DELAY_MS/)
  assert.doesNotMatch(source, /metadataWithDeferredNewtab/)
  assert.doesNotMatch(singleCreate, /deferredLoad/)
  assert.doesNotMatch(burstCreate, /deferredLoad/)
  assert.doesNotMatch(singleCreate, /DEFERRED_NEWTAB_PLACEHOLDER_URL/)
  assert.doesNotMatch(burstCreate, /DEFERRED_NEWTAB_PLACEHOLDER_URL/)

  // Tabs are born at the resolved newtab URL with the surface stamped.
  assert.match(singleCreate, /url: targetUrl/)
  assert.match(burstCreate, /url: targetUrl/)
  assert.match(singleCreate, /metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl\(undefined, targetUrl\)/)
  assert.match(burstCreate, /metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl\(undefined, targetUrl\)/)

  // Burst BACKGROUND tabs stay deferred natively (real model tabs with
  // deferred navigation that loads on first show) — the retained background flow.
  assert.match(burstCreate, /lazyBrowserTabs: true/)

  // Pre-paint pane background is plumbed through webPreferences.
  assert.match(singleCreate, /webPreferences: radiusContentWebPreferencesForNewTab\(window\)/)
  assert.match(burstCreate, /webPreferences: radiusContentWebPreferencesForNewTab\(window\)/)
  assert.match(source, /const RADIUS_CONTENT_PANE_BACKGROUND_LIGHT = '#FCFCFB'/)
  assert.match(source, /const RADIUS_CONTENT_PANE_BACKGROUND_DARK = '#0F0F0F'/)
  assert.match(source, /getNativeAppearanceForWindow\(window\) === 'dark'/)
})

test('renderer active newtab creates load the target immediately with no stamp', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const createTab = sliceBetween(
    source,
    'const createTab = React.useCallback',
    'const createActiveTab = React.useCallback',
  )
  const createActiveTab = sliceBetween(
    source,
    'const createActiveTab = React.useCallback',
    'const createOrAdoptActiveTab = React.useCallback',
  )

  // Active creates match Cmd+T: the native tab is born at the real newtab URL.
  // Do not reuse the blank prewarm/deferred-load path for active tabs; missing
  // the native highlighted gate leaves the selected tab blank.
  for (const [label, slice] of [['createTab', createTab], ['createActiveTab', createActiveTab]] as const) {
    assert.match(slice, /const nativeLoadTarget = loadTarget/, `${label} must create at the target URL`)
    assert.doesNotMatch(slice, /deferredLoadUrl: loadTarget/, `${label} must not defer active newtab loads`)
    assert.doesNotMatch(slice, /deferredLoadDelayMs: 0/, `${label} must not schedule active deferred loads`)
    assert.doesNotMatch(slice, /deferredLoadOnlyIfHighlighted: true/, `${label} must not depend on the highlighted gate`)
    assert.doesNotMatch(slice, /DEFERRED_NEWTAB_PLACEHOLDER_URL/, `${label} must not create active tabs at about:blank`)
    assert.doesNotMatch(slice, /DEFERRED_NEWTAB_MATERIALIZE_DELAY_MS/, `${label} must not use the deleted delay`)
    assert.doesNotMatch(slice, /metadataWithDeferredNewtab/, `${label} must not stamp active creates`)
    assert.doesNotMatch(slice, /deferredNewtab\.nativeMaterializeScheduled/, `${label} has no materialize window`)
    assert.match(
      slice,
      /metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl\(undefined, loadTarget\)/,
      `${label} stamps the radius-core surface instance for the target at birth`,
    )
  }
  assert.doesNotMatch(source, /DEFERRED_NEWTAB_MATERIALIZE_DELAY_MS/)

  // Burst background tabs now use BrowserWindow.createBrowserTabs with
  // lazyBrowserTabs; Radius no longer maintains a renderer about:blank path.
  assert.doesNotMatch(source, /const createBlankTabs = React\.useCallback/)
  assert.doesNotMatch(source, /metadataWithDeferredNewtab/)
  assert.doesNotMatch(source, /DEFERRED_NEWTAB_PLACEHOLDER_URL/)
  assert.doesNotMatch(source, /ACTIVE_CREATE_SYNC_QUIET_MS/)
})

test('tab-manager stamps the surface instance for the deferred-load destination', () => {
  const source = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  const open = sliceBetween(source, 'open(url?', 'splitWithNewTab(')
  const requestCreateNow = sliceBetween(
    source,
    'private async requestCreateActiveTabNow',
    'removeWithoutDestroy',
  )

  // A newtab create born at about:blank carries its real destination in
  // deferredLoadUrl; the radius-core surface instance must be computed from it,
  // not stripped by the placeholder URL.
  assert.match(open, /const surfaceInstanceUrl = options\.deferredLoadUrl\?\.trim\(\) \|\| targetUrl/)
  assert.match(open, /metadataWithRadiusCoreSurfaceInstance\(\s*options\.metadata \?\? options\.initialObservedState\?\.metadata,\s*surfaceInstanceUrl,\s*\)/)
  assert.match(requestCreateNow, /const surfaceInstanceUrl = attachOptions\.deferredLoadUrl\?\.trim\(\) \|\| targetUrl/)
})

// ---------------------------------------------------------------------------
// 2. Contentview binds immediately: no nulling, no "Loading tab…" flash.
// ---------------------------------------------------------------------------

test('split cells bind the contentview immediately with no newtab placeholder window', () => {
  const cellSource = readRepoFile('src/renderer/features/shell/components/browser-split-cell.tsx')
  const contentSource = readRepoFile('src/renderer/features/shell/components/browser-cell-content.tsx')

  assert.doesNotMatch(cellSource, /deferContentViewBinding/)
  assert.match(cellSource, /const webContents = getWebContentsById\(leaf\.tabId\)/)
  assert.doesNotMatch(contentSource, /Loading tab&hellip;/)
})

// ---------------------------------------------------------------------------
// 3. Pre-paint pane background rides on every content webPreferences string.
// ---------------------------------------------------------------------------

test('content webPreferences carry a theme-resolved pane backgroundColor at create time', () => {
  const tabManagerSource = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  const runtimeSource = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.match(tabManagerSource, /export const RADIUS_CONTENT_PANE_BACKGROUND_LIGHT = '#FCFCFB'/)
  assert.match(tabManagerSource, /export const RADIUS_CONTENT_PANE_BACKGROUND_DARK = '#0F0F0F'/)
  assert.match(
    tabManagerSource,
    /return `\$\{RADIUS_CONTENT_WEB_PREFERENCES\},backgroundColor=\$\{radiusContentPaneBackgroundColor\(\)\}`/,
  )
  // Every create/restore call site resolves the background at call time.
  assert.doesNotMatch(tabManagerSource, /webPreferences: RADIUS_CONTENT_WEB_PREFERENCES,/)
  assert.doesNotMatch(runtimeSource, /webPreferences: RADIUS_CONTENT_WEB_PREFERENCES,/)
  assert.match(tabManagerSource, /webPreferences: radiusContentWebPreferences\(\),/)
  assert.match(runtimeSource, /webPreferences: radiusContentWebPreferences\(\),/)
})

test('Electron fork honors backgroundColor from the holder webPreferences feature string', () => {
  const preferences = readWorkspaceFile('electron-dev/src/electron/shell/browser/web_contents_preferences.cc')
  // The holder parses its feature string into plain (non-hidden) dictionary
  // entries; WebContentsPreferences must read backgroundColor from both.
  assert.match(
    preferences,
    /GetHidden\(options::kBackgroundColor, &background_color\) \|\|\s*\n?\s*web_preferences\.Get\(options::kBackgroundColor, &background_color\)/,
  )
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  // New render frames re-apply the preferences background (upstream behavior
  // the string path now reaches).
  assert.match(holder, /params->web_preferences = options\.web_preferences/)
})

// ---------------------------------------------------------------------------
// 4. Boot-shell pixel fidelity + no entrance animation on hydration.
// ---------------------------------------------------------------------------

test('boot shell renders the settled composer replica: model, speed, effort, permissions, focus hint', () => {
  const bootShell = readRepoFile('src/renderer/internal-pages/chat/boot-shell.ts')
  const boot = readRepoFile('src/renderer/internal-pages/chat/boot.ts')

  assert.match(bootShell, /const COMPOSER_FOCUS_HINT = '⌘E to focus'/)
  assert.match(bootShell, /data-radius-boot-composer-focus-hint/)
  assert.match(bootShell, /const MODEL_SELECTOR_LABEL = 'Opus'/)
  assert.match(bootShell, /aria-label="Select model"/)
  assert.match(bootShell, /chat-input-thinking-level-label-slot/)
  assert.match(bootShell, /class="chat-input-thinking-level-label-current"/)
  assert.doesNotMatch(bootShell, /class="chat-input-thinking-level-label-enter"/)
  assert.match(bootShell, /function speedToggleMarkup/)
  assert.match(bootShell, /presentationSeed\?\.runtime\.showSpeed/)
  assert.match(bootShell, /presentationSeed\?\.runtime\.selection\.speed/)
  assert.match(bootShell, /chat-input-speed-toggle-label/)
  assert.match(bootShell, /data-animate="false" class="chat-input-speed-toggle-icon/)
  assert.match(bootShell, /function permissionSelectorMarkup/)
  assert.match(bootShell, /presentationSeed\?\.runtime\.selection\.permissionMode/)
  assert.match(bootShell, /chat-input-permission-toggle/)
  assert.match(bootShell, /chat-input-permission-reveal-label/)
  assert.match(bootShell, /Bypass permissions/)
  assert.match(bootShell, /pointer-events-none relative overflow-visible px-2 pb-0\.5/)
  assert.match(
    bootShell,
    /modelSelectorMarkup\(modelLabel\)[\s\S]*showSpeed \? speedToggleMarkup\(speed\)[\s\S]*effortIndicatorMarkup[\s\S]*permissionSelectorMarkup\(permissionMode\)/,
  )
  assert.match(bootShell, /function effortIndicatorIconMarkup/)
  assert.match(bootShell, /presentationSeed\?\.runtime\.intelligenceTotalBars/)
  assert.match(bootShell, /index < normalizedFilledBars/)
  assert.match(bootShell, /index < normalizedTotalBars/)
  assert.match(bootShell, /presentationSeed\?\.runtime\.modelLabel/)
  assert.match(bootShell, /presentationSeed\?\.runtime\.intelligenceLabel/)
  assert.match(bootShell, /presentationSeed\?\.profile\.colorHex/)
  assert.match(boot, /readNewtabPresentationSeedFromUrl/)
  assert.match(boot, /readStagedNewtabPresentationSeed/)
  assert.match(boot, /readCachedNewtabPresentationSeed/)
  assert.match(boot, /selectNewtabPresentationSeed/)
  assert.match(boot, /clearStagedNewtabPresentationSeed/)
  assert.match(boot, /stripNewtabPresentationSeedFromUrl/)
  assert.match(boot, /hasInitialChatComposerFocus\(window\.location\.href\)/)
  assert.match(boot, /stripInitialChatComposerFocus/)
  assert.match(bootShell, /if \(initialComposerFocus\) pageFocus\.requestInitialComposerFocus\(\)/)
  // Geometry mirrors useInputFrameHeightVar so the composer/logo land on the
  // app's measured positions, not the CSS fallback constants.
  assert.match(bootShell, /function syncBootShellInputFrameGeometry/)
  assert.match(bootShell, /--internal-chat-start-input-translate-y/)
  assert.match(bootShell, /--chat-input-frame-half-height/)
  assert.match(bootShell, /START_GROUP_VERTICAL_OFFSET_PX = -8/)
})

test('boot shell omits the default-browser banner and the app matches', () => {
  const bootShell = readRepoFile('src/renderer/internal-pages/chat/boot-shell.ts')
  const chatMain = readRepoFile('src/renderer/internal-pages/chat/main.tsx')

  // The boot shell no longer hardcodes the banner...
  assert.doesNotMatch(bootShell, /newtab-default-browser-prompt/)
  // ...and the app renders it only after a positive host status: unknown
  // first frame, promoted to visible by newtab:default-browser-status.
  assert.match(chatMain, /useState<DefaultBrowserPromptState>\('unknown'\)/)
  assert.match(chatMain, /if \(current === 'unknown'\) return 'visible'/)
  assert.match(
    chatMain,
    /\(defaultBrowserPromptState === 'visible' \|\| defaultBrowserPromptState === 'pending'\) &&/,
  )
})

test('boot-shell hydration renders the start screen settled with no entrance animation', () => {
  const bootShell = readRepoFile('src/renderer/internal-pages/chat/boot-shell.ts')
  const chatMain = readRepoFile('src/renderer/internal-pages/chat/main.tsx')
  const css = readRepoFile('src/renderer/shared/styles/browser-shell.css')

  // Boot shell paints the settled still frame.
  assert.match(bootShell, /internal-chat-start-screen internal-chat-start-screen--settled/)
  // The app mounts settled while the boot shell is still up, and only for
  // that hydration overlay — later in-app start surfaces animate again.
  assert.match(chatMain, /const suppressStartEntranceRef = React\.useRef\(!isPrelaunchBootShellDismissed\(\)\)/)
  assert.match(chatMain, /if \(!shouldRenderStartOverlay\) suppressStartEntranceRef\.current = false/)
  assert.match(chatMain, /internal-chat-start-screen internal-chat-start-screen--settled/)
  // The settled modifier disables the logo enter animation.
  assert.match(
    css,
    /\.internal-chat-start-screen--settled \.internal-chat-start-logo[\s\S]{0,220}animation: none/,
  )
})
