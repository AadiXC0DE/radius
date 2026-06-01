import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const repoRoot = join(import.meta.dirname, '../../..')
const webContentsSourcePath = join(
  repoRoot,
  'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
)
const contentViewElementSourcePath = join(
  repoRoot,
  'electron-dev/src/electron/lib/renderer/content-view/content-view-element.ts',
)
const browserWindowSourcePath = join(
  repoRoot,
  'electron-dev/src/electron/shell/browser/api/electron_api_browser_window.cc',
)
const browserContextSourcePath = join(
  repoRoot,
  'electron-dev/src/electron/shell/browser/electron_browser_context.cc',
)
const axPlatformNodeCocoaSourcePath = join(
  repoRoot,
  'electron-dev/src/ui/accessibility/platform/ax_platform_node_cocoa.mm',
)

test('Electron renderer webContents.getAll reuses existing handles without native rehydration', async () => {
  const source = await readFile(webContentsSourcePath, 'utf8')

  assert.match(
    source,
    /if \(existing && !existing\.isDestroyed\) \{\s*handles\.push\(existing\)\s*continue\s*\}/,
    'getAll() should not run fromId()._hydrateFromBinding() for every existing tab',
  )
  assert.doesNotMatch(
    source,
    /let stateChanged = this\._refreshBrowserIdentity\(\)/,
    'per-WebContents events should update from event payloads, not sync-refresh identity on every event',
  )
})

test('Electron renderer restore seeds tab handles from session snapshots', async () => {
  const source = await readFile(webContentsSourcePath, 'utf8')

  assert.match(
    source,
    /initialObservedState: observedStateFromRestoreTab\(tab, index, activeIndex\)/,
    'restoreWindowSession() should seed restored handles from saved tab state',
  )
  assert.match(
    source,
    /initialHydration: 'identity'/,
    'restoreWindowSession() should only sync-refresh native identity during bulk restore',
  )
  assert.match(
    source,
    /options\.initialHydration === 'identity'[\s\S]*?this\._refreshBrowserIdentity\(\)[\s\S]*?options\.initialHydration !== 'none'/,
    'the WebContents constructor should support identity-only and no-hydration modes',
  )
})

test('Electron content-view observed state uses cached native tab state', async () => {
  const source = await readFile(contentViewElementSourcePath, 'utf8')

  assert.match(
    source,
    /const contentViewTabStates = new WeakMap<HTMLElement, Map<number, any>>\(\)/,
    'content-view elements should cache native tab events instead of polling getTabs() repeatedly',
  )
  assert.match(
    source,
    /cacheContentViewEventState\(this, event\)/,
    'native content-view callbacks should seed the observed-state cache from event payloads',
  )
  assert.match(
    source,
    /hasNativeImpl \? false : readContentViewBoolean\(target, 'loading'\)/,
    'native content-view observed state should not sync-read loading when no event cache exists',
  )
  assert.match(
    source,
    /hasNativeImpl \? '' : readContentViewString\(target, 'url'\)/,
    'native content-view observed state should not sync-read URL when no event cache exists',
  )
  assert.match(
    source,
    /if \(contentViewTabStates\.has\(target as HTMLElement\)\) \{\s*return null;\s*\}/,
    'a native getTabs() seed miss should not turn into a permanent poll loop',
  )
})

test('Electron browser tab change notifications do not post dangling WebContents pointers', async () => {
  const source = await readFile(browserWindowSourcePath, 'utf8')

  assert.match(
    source,
    /std::set<int32_t>& PendingBrowserTabChangeWindowIds\(\)/,
    'coalesced browser-tab change tasks should be keyed by stable BrowserWindow id',
  )
  assert.match(
    source,
    /base::BindOnce\(&BrowserWindow::EmitPendingBrowserTabsChanged,\s*window->weak_factory_\.GetWeakPtr\(\), window_id\)/,
    'browser-tab change tasks should bind a BrowserWindow WeakPtr instead of a raw WebContents pointer',
  )
  assert.match(
    source,
    /content::WebContents\* embedder = api_web_contents_->web_contents\(\);[\s\S]*?if \(!embedder \|\| embedder->IsBeingDestroyed\(\)\)\s*return;/,
    'the emit path should resolve and validate the embedder only when the posted task runs',
  )
  assert.doesNotMatch(
    source,
    /base::BindOnce\(&BrowserWindow::EmitBrowserTabsChangedForEmbedder,\s*embedder\)/,
    'posted browser-tab change tasks must not retain a raw WebContents pointer',
  )
  assert.doesNotMatch(
    source,
    /std::set<content::WebContents\*>& PendingBrowserTabChangeEmbedders/,
    'pending coalescing should not keep destroyed WebContents pointers',
  )
})

test('Electron browser-process URL loader factory is not modeled as a navigation', async () => {
  const source = await readFile(browserContextSourcePath, 'utf8')
  const functionStart = source.indexOf(
    'ElectronBrowserContext::GetURLLoaderFactory()',
  )
  const functionEnd = source.indexOf(
    'content::PushMessagingService*',
    functionStart,
  )
  const getURLLoaderFactorySource = source.slice(functionStart, functionEnd)

  assert.match(
    getURLLoaderFactorySource,
    /browser-process services such as omnibox\s*\n\s*\/\/ suggestions/,
    'the browser-process URL loader factory should document why it is not a navigation factory',
  )
  assert.match(
    getURLLoaderFactorySource,
    /network::mojom::kBrowserProcessId/,
    'browser-process services should use the browser process id for shared URL loader factories',
  )
  assert.match(
    getURLLoaderFactorySource,
    /URLLoaderFactoryType::\s*\n\s*kDocumentSubResource/,
    'browser-process services should be routed through a non-navigation factory type',
  )
  assert.doesNotMatch(
    getURLLoaderFactorySource,
    /URLLoaderFactoryType::kNavigation/,
    'omnibox/autofill/password browser-process fetches must not create frame-less navigation factories',
  )
  assert.doesNotMatch(
    getURLLoaderFactorySource,
    /WillCreateURLLoaderFactory\(\s*this,\s*nullptr,\s*-1,/,
    'browser-process fetches should not use the legacy invalid process id path',
  )
})

test('Chromium macOS accessibility text annotations tolerate non-static marker owners', async () => {
  const source = await readFile(axPlatformNodeCocoaSourcePath, 'utf8')
  const functionStart = source.indexOf(
    '- (void)addTextAnnotationsIn:(const AXRange*)axRange',
  )
  const functionEnd = source.indexOf(
    '- (NSRange)rangeForTextMarkerRange',
    functionStart,
  )
  const annotationSource = source.slice(functionStart, functionEnd)

  assert.match(
    annotationSource,
    /if \(!markers_anchor \|\|\s*markers_anchor->GetRole\(\) != ax::mojom::Role::kStaticText\) \{\s*continue;\s*\}/,
    'AX text annotation queries should skip invalid marker owners instead of DCHECK-crashing the browser',
  )
  assert.doesNotMatch(
    annotationSource,
    /DCHECK\(markers_anchor->GetRole\(\) == ax::mojom::Role::kStaticText\)/,
    'debug Electron should not crash when AX clients query attributed strings for non-static marker owners',
  )
})
