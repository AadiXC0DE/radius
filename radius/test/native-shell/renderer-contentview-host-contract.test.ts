import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function source(relativePath: string): string {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')
}

test('browser panes delegate native ContentView lifetime to a stable window host', () => {
  const viewport = source('src/renderer/features/contentview/components/content-viewport.tsx')
  const hostService = source(
    'src/renderer/features/contentview/runtime/renderer-contentview-host-service.ts',
  )
  const fullscreenController = source(
    'src/renderer/features/contentview/runtime/renderer-content-fullscreen-controller.ts',
  )
  const browserCell = source('src/renderer/features/shell/components/browser-cell-content.tsx')
  const readAnything = source(
    'src/renderer/features/read-anything/components/read-anything-side-panel.tsx',
  )

  assert.match(viewport, /hostId: string/)
  assert.match(viewport, /rendererContentViewHostService\.mount\(hostId, hostOwner, element/)
  assert.match(viewport, /rendererContentViewHostService\.bind\(/)
  assert.match(viewport, /rendererContentViewHostService\.focus\(/)
  assert.doesNotMatch(viewport, /\.bindWebContents\(/)
  assert.doesNotMatch(viewport, /\.unbindWebContents\(/)

  assert.match(browserCell, /hostId=\{`browser-cell:\$\{cell\.leaf\.id\}`\}/)
  assert.match(readAnything, /hostId=\{`read-anything:\$\{surface\.id\}`\}/)
  assert.match(hostService, /currentBoundWebContentsId === identity\.webContentsId/)
  assert.match(hostService, /bind:cleanup-retain-for-rebind/)
  assert.match(hostService, /host\.mountGeneration !== mountGeneration/)
  assert.match(hostService, /boundWebContentsId\(element\) === expectedWebContentsId/)
  assert.match(hostService, /syncMountedViewportRects\(\): number/)
  assert.match(fullscreenController, /host\.onChange\(this\.handleChange\)/)
  assert.match(fullscreenController, /visibleWebContentsIds\(this\.source\)/)
  assert.doesNotMatch(viewport, /'enter-html-full-screen'/)
  assert.doesNotMatch(browserCell, /onHtmlFullscreenChange=/)
})

test('native renderer root excludes the recursive compatibility tree', () => {
  const browserFrame = source(
    'src/renderer/features/shell/components/browser-frame.tsx',
  )
  const rendererRoot = source('src/renderer/app/renderer-root.tsx')
  const nativeHostApp = source('src/renderer/app/native-browser-host-app.tsx')
  const nativeSidechatSurfaceHook = source(
    'src/renderer/features/chat/host/use-native-sidechat-content-surface.ts',
  )
  const nativeSidechatSurfaceService = source(
    'src/renderer/features/chat/host/renderer-native-sidechat-surface-service.ts',
  )
  const frameShell = source(
    'src/renderer/features/shell/components/browser-shell-frame-shell.tsx',
  )
  const splitCell = source('src/renderer/features/shell/components/browser-split-cell.tsx')
  const implementationStart = splitCell.indexOf('function BrowserSplitCellImplementation')
  const implementationEnd = splitCell.indexOf('\nexport const BrowserSplitCell', implementationStart)

  assert.ok(implementationStart >= 0)
  assert.ok(implementationEnd > implementationStart)

  const implementation = splitCell.slice(implementationStart, implementationEnd)
  assert.match(rendererRoot, /import\('\.\/native-browser-host-app'\)/)
  assert.match(rendererRoot, /import\('\.\/App'\)/)
  assert.match(nativeHostApp, /data-native-browser-content-host=""/)
  assert.match(nativeHostApp, /function NativeBrowserRuntimeHost/)
  assert.match(nativeHostApp, /useBrowserTabRuntime\(\{[\s\S]*compatibilityTabPresentation: false,[\s\S]*\}\)/)
  assert.match(nativeHostApp, /useBrowserShellBenchmarkBridge\(runtime, \{/)
  assert.match(nativeHostApp, /enabled: window\.browserShell\.isTestBridgeEnabled/)
  assert.doesNotMatch(nativeHostApp, /TabsContextProvider/)
  assert.doesNotMatch(nativeHostApp, /ChatSidePanel/)
  assert.doesNotMatch(nativeSidechatSurfaceHook, /rendererNativeSidechatSurfaceService\.update/)
  assert.match(nativeSidechatSurfaceHook, /React\.useSyncExternalStore/)
  assert.match(nativeSidechatSurfaceService, /window\.webContents\.create\(/)
  assert.match(nativeSidechatSurfaceService, /detached: true/)
  assert.match(nativeSidechatSurfaceService, /attachNativeBrowserShellContentSurface/)
  assert.doesNotMatch(
    nativeHostApp,
    /useBrowserShellFrameSession|BrowserShellFrameProvider|BrowserShellFrameShell|BrowserSplitLayout|BrowserFrame|TwoPaneLayout/,
  )
  assert.doesNotMatch(browserFrame, /NativeBrowserFrameHost|nativeViewportHosting/)
  assert.match(frameShell, /<BrowserSplitLayout node=\{splitTree\.activeSlot\.root\} \/>/)
  assert.doesNotMatch(frameShell, /nativeViewportHosting/)
  assert.doesNotMatch(splitCell, /\buseBrowserCell\b/)
  assert.doesNotMatch(splitCell, /NativeBrowserSplitCellGate|NativeBrowserSplitCellHost/)
  assert.doesNotMatch(splitCell, /nativeViewportHosting/)
  assert.match(implementation, /<BrowserCellProvider value=\{cellValue\}>/)
  assert.match(implementation, /<ProjectGitDiffDockProvider/)
})

test('native split smoke derives readiness and pane identity without renderer chrome geometry', () => {
  const harness = source('scripts/radius-omnibox-parity-virtual-display.mjs')
  const splitStart = harness.indexOf('async function runSplitToolbarSmoke')
  const splitEnd = harness.indexOf('async function runExtensionToolbarSmoke')

  assert.ok(splitStart >= 0)
  assert.ok(splitEnd > splitStart)

  const splitSmoke = harness.slice(splitStart, splitEnd)
  assert.match(harness, /getNativeBrowserShellViewportDiagnosticsForTest\(snapshot\.activeTabId\)/)
  assert.match(harness, /diagnostics\.hostViewportRectOverrideActive === true/)
  assert.match(splitSmoke, /legacyBrowserCellCount/)
  assert.match(splitSmoke, /assert\.equal\(focusedSplitDom\.legacyBrowserCellCount, 0\)/)
  assert.doesNotMatch(
    splitSmoke,
    /const cells = \[\.\.\.document\.querySelectorAll\('\[data-native-browser-cell\]'\)\]/,
  )
  assert.doesNotMatch(
    splitSmoke,
    /getAttribute\('data-native-address-bar-surface'\)/,
  )
})
