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
const webContentsHolderSourcePath = join(
  repoRoot,
  'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
)
const webAuthnDelegateMacSourcePath = join(
  repoRoot,
  'electron-dev/src/electron/shell/browser/webauthn/electron_authenticator_request_delegate_mac.mm',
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
    /if \(existing && !existing\.isDestroyed\) \{\s*handles\.push\(existing\);?\s*continue;?\s*\}/,
    'getAll() should not run fromId()._hydrateFromBinding() for every existing tab',
  )
  assert.doesNotMatch(
    source,
    /let stateChanged = this\._refreshBrowserIdentity\(\)/,
    'per-WebContents events should update from event payloads, not sync-refresh identity on every event',
  )
})

test('Electron current-window snapshots trust the bulk native tuple without per-tab sync hydration', async () => {
  const source = await readFile(webContentsSourcePath, 'utf8')
  const snapshotStart = source.indexOf('function createCurrentWindowSnapshot(')
  const snapshotEnd = source.indexOf('\nfunction emitCurrentWindowSnapshot(', snapshotStart)
  const snapshotSource = source.slice(snapshotStart, snapshotEnd)

  assert.match(
    snapshotSource,
    /if \(!nativeState\) \{[\s\S]*?handle\._hydrateFromBinding\(\)/,
    'bulk native state should eliminate per-handle synchronous hydration',
  )
  assert.doesNotMatch(
    snapshotSource,
    /for \(const handle of currentHandles\) \{\s*handle\._hydrateFromBinding\(\);?\s*\}\s*const handleById/,
    'snapshot construction must not unconditionally rehydrate every tab',
  )
})

test('Electron renderer restore uses the native bulk restore path', async () => {
  const source = await readFile(webContentsSourcePath, 'utf8')
  const restoreStart = source.indexOf('  restoreWindowSession(\n    session: WebContentsRestoreWindowSession,')
  const restoreEnd = source.indexOf('\n  /**\n   * Subscribe to browser-process changes', restoreStart)
  const restoreSource = source.slice(restoreStart, restoreEnd)

  assert.match(
    source,
    /restoreWindowSession\(sessionJson: string, optionsJson: string\): WebContentsNativeRestoreWindowSessionResult/,
    'the renderer binding contract should expose native bulk restore',
  )
  assert.match(
    restoreSource,
    /getBinding\(\)\.restoreWindowSession\(/,
    'restoreWindowSession() should create restored holders through the native bulk restore path',
  )
  assert.match(
    restoreSource,
    /webContents\.fromId\(wcId, \{[\s\S]*?adopt: true,[\s\S]*?hydrate: false,[\s\S]*?initialObservedState: observedStateFromRestoreTab\(restoreTab, index, activeIndex\),[\s\S]*?initialHydration: 'identity'[\s\S]*?\}\)/,
    'restoreWindowSession() should adopt native-restored holders back into JS handles without eager hydration',
  )
  assert.doesNotMatch(
    restoreSource,
    /url: tab\.url/,
    'restoreWindowSession() must not create every restored tab with its saved URL eagerly',
  )
})

test('Electron native window restore seeds background tab URLs without eager loads', async () => {
  const source = await readFile(webContentsHolderSourcePath, 'utf8')
  const restoreStart = source.indexOf('WebContentsHolder::RestoreWindowSession(')
  const restoreEnd = source.indexOf('// static\nWebContentsHolder* WebContentsHolder::FromId', restoreStart)
  const restoreSource = source.slice(restoreStart, restoreEnd)

  assert.match(
    restoreSource,
    /params->initial_url = GURL\("about:blank"\)/,
    'restored holder construction should not navigate every saved URL eagerly',
  )
  assert.match(
    restoreSource,
    /const bool load_immediately = active;/,
    'only the active restored tab should load during startup restore',
  )
  assert.match(
    restoreSource,
    /RestoreNavigationEntriesForTab\([\s\S]*?load_immediately/,
    'restore should seed NavigationController entries and defer LoadIfNecessary for background tabs',
  )
  assert.match(
    source,
    /void WebContentsHolder::LoadRestoredNavigationIfNeeded\(\)[\s\S]*?web_contents_->GetController\(\)\.LoadIfNecessary\(\);/,
    'deferred restored tabs should load when the holder is activated or bound to a visible viewport',
  )
})

test('Electron macOS WebAuthn treats missing Touch ID entitlement as unavailable', async () => {
  const source = await readFile(webAuthnDelegateMacSourcePath, 'utf8')
  const functionStart = source.indexOf(
    'ElectronWebAuthenticationDelegate::GetTouchIdAuthenticatorConfig',
  )
  const functionEnd = source.indexOf('\n}\n\n}  // namespace electron', functionStart)
  const functionSource = source.slice(functionStart, functionEnd)

  assert.match(
    source,
    /#include "crypto\/apple\/keychain_util\.h"/,
    'the WebAuthn delegate should inspect the app entitlement before enabling Touch ID',
  )
  assert.match(
    functionSource,
    /ExecutableHasKeychainAccessGroupEntitlement\(\s*access_group\s*\)/,
    'Touch ID WebAuthn should require a matching keychain-access-groups entitlement',
  )
  assert.match(
    functionSource,
    /return std::nullopt;[\s\S]*?std::string metadata_secret =/,
    'missing entitlement should disable Touch ID before generating/storing metadata secrets',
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
    /const cachedTabs = contentViewTabStates\.get\(target as HTMLElement\);[\s\S]*?if \(cachedTabs\) \{[\s\S]*?return null;\s*\}/,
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
    'ElectronBrowserContext::CreateURLLoaderFactoryBuilder()',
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
