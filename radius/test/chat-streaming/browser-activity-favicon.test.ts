import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  faviconForBrowserActivityTarget,
  faviconSourceForBrowserActivityTarget,
} from '../../src/renderer/features/chat/components/browser-activity-favicon.ts'

const tabs = [
  { tabId: 12, browserTabId: 42, rendererWebContentsId: 112, url: 'https://x.com/home', favicon: 'https://abs.twimg.com/favicons/twitter.3.ico' },
  { tabId: 20, browserTabId: 50, rendererWebContentsId: 120, url: 'https://example.com/', favicon: 'data:image/png;base64,example' },
]
const eventXDataUri = 'data:image/png;base64,event-x-favicon'
const repoRoot = join(import.meta.dirname, '../../..')

test('browser activity favicon keeps the renderable event snapshot until the exact live tab has a render-ready favicon', () => {
  assert.equal(faviconSourceForBrowserActivityTarget({
    tabId: '12',
    browserTabId: '42',
    url: 'https://x.com/home',
    favicon: eventXDataUri,
  }, tabs), eventXDataUri)
})

test('browser activity favicon does not cross-match other identity namespaces when renderer tab identity is present', () => {
  assert.equal(faviconSourceForBrowserActivityTarget({
    tabId: '999',
    browserTabId: '42',
    webContentsId: 112,
    url: 'https://x.com/home',
    favicon: eventXDataUri,
  }, tabs), eventXDataUri)
})

test('browser activity favicon resolves from live tab identity before URL fallbacks', () => {
  assert.equal(faviconForBrowserActivityTarget({
    browserTabId: '42',
    url: 'https://stale.example/path',
  }, tabs), 'https://abs.twimg.com/favicons/twitter.3.ico')
})

test('browser activity favicon replaces a stale New Tab event favicon with the live site favicon', () => {
  assert.equal(faviconSourceForBrowserActivityTarget({
    browserTabId: '42',
    url: 'radius://newtab/',
    favicon: 'radius://assets/favicon.png',
  }, tabs), 'https://abs.twimg.com/favicons/twitter.3.ico')
})

test('browser activity favicon never renders a Radius New Tab icon for an external site', () => {
  assert.equal(faviconSourceForBrowserActivityTarget({
    browserTabId: '99',
    url: 'https://www.reddit.com/r/programming/',
    favicon: 'radius://newtab/assets/favicon.svg',
  }, []), 'https://www.reddit.com/r/programming/')
})

test('browser activity favicon does not confuse native browser ids with renderer tab ids', () => {
  assert.equal(faviconForBrowserActivityTarget({
    browserTabId: '5',
    webContentsId: 105,
    url: 'https://x.com/',
  }, [
    { tabId: 2, browserTabId: 5, rendererWebContentsId: 105, url: 'https://x.com/', favicon: 'x-icon' },
    { tabId: 5, browserTabId: 8, rendererWebContentsId: 108, url: 'https://github.com/', favicon: 'github-icon' },
  ]), 'x-icon')
})

test('browser activity favicon resolves exact and unique same-origin tab URLs', () => {
  assert.equal(faviconForBrowserActivityTarget({
    url: 'https://x.com/home#timeline',
  }, tabs), 'https://abs.twimg.com/favicons/twitter.3.ico')
  assert.equal(faviconForBrowserActivityTarget({
    url: 'https://x.com/i/lists',
  }, tabs), 'https://abs.twimg.com/favicons/twitter.3.ico')
})

test('browser activity favicon avoids ambiguous same-origin matches', () => {
  assert.equal(faviconForBrowserActivityTarget({ url: 'https://x.com/i/lists' }, [
    ...tabs,
    { tabId: 13, url: 'https://x.com/explore', favicon: 'data:image/png;base64,other' },
  ]), undefined)
})

test('browser activity favicon keeps same-origin tabs isolated by native identity across redirects', () => {
  assert.equal(faviconForBrowserActivityTarget({
    browserTabId: '71',
    webContentsId: 501,
    url: 'https://x.com/i/flow/login',
  }, [
    { tabId: 21, browserTabId: 71, rendererWebContentsId: 121, url: 'https://x.com/home', favicon: 'x-home-icon' },
    { tabId: 22, browserTabId: 72, rendererWebContentsId: 122, url: 'https://x.com/explore', favicon: 'x-explore-icon' },
  ]), 'x-home-icon')
})

test('shell and standalone chat surfaces provide live tab favicon candidates', () => {
  const toolHostProvider = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/chat/components/browser-shell-tool-host-provider.tsx'),
    'utf8',
  )
  const shellSurface = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/chat/components/chat-surface.tsx'),
    'utf8',
  )
  const standaloneSurface = readFileSync(
    join(repoRoot, 'radius/src/renderer/internal-pages/chat/main.tsx'),
    'utf8',
  )
  const hostSync = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/tabs/hooks/use-active-tab-host-sync.ts'),
    'utf8',
  )
  const chatHost = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/chat/host/browser-shell-chat-host.tsx'),
    'utf8',
  )
  const chatBridge = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts'),
    'utf8',
  )
  const tabsContext = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/tabs/context/tabs-context.tsx'),
    'utf8',
  )
  const renderableFaviconHook = readFileSync(
    join(repoRoot, 'radius/src/renderer/shared/hooks/use-renderable-favicon.ts'),
    'utf8',
  )
  const codexRunner = readFileSync(
    join(repoRoot, 'radius/src/main/lib/codex/codex-bridge-runner.ts'),
    'utf8',
  )
  const browserHarnessService = readFileSync(
    join(repoRoot, 'radius/src/main/features/browser-harness/rpc/browser-harness-service.ts'),
    'utf8',
  )
  const browserTabsOperation = readFileSync(
    join(repoRoot, 'radius/src/main/features/browser-harness/operations/tabs.ts'),
    'utf8',
  )

  assert.match(shellSurface, /browserTabs=\{controller\.toolHost\.browserTabs\}/)
  assert.match(shellSurface, /browserTabs: host\.browserTabs/)
  assert.match(standaloneSurface, /browserTabs: context\?\.openBrowserTabs/)
  assert.match(hostSync, /favicon:\s*getCachedFaviconDataUri\(rawFavicon\)/)
  assert.doesNotMatch(hostSync, /getCachedFaviconDataUri\(rawFavicon\) \?\? rawFavicon/)
  assert.match(hostSync, /ensureFaviconDataUri\(tab\.favicons\[0\]\)/)
  assert.match(hostSync, /React\.useSyncExternalStore\([\s\S]*?subscribeFaviconCache/)
  assert.match(
    tabsContext,
    /const hostBrowserTabs = useActiveTabHostSync\([\s\S]*?browserTabs: hostBrowserTabs/,
  )
  assert.match(
    chatHost,
    /resolveChatContext\(activeConversation, \{ browserTabs: state\.browserTabs \}\)/,
  )
  assert.match(
    chatHost,
    /\[activeConversation, resolveChatContext, state\.browserTabs\]/,
  )
  assert.match(chatBridge, /browserTabsSnapshotSignature/)
  assert.match(
    chatBridge,
    /\[browserTabsSnapshotSignature, desiredSignature, host\.runtimeSelectionRevision\]/,
  )
  assert.ok(toolHostProvider.includes('rounded-[2px]'))
  assert.ok(toolHostProvider.includes('style={{ opacity: 1 }}'))
  assert.ok(toolHostProvider.includes('data-browser-activity-icon="loading"'))
  assert.match(toolHostProvider, /if \(!rawFavicon \|\| faviconFailed\) \{[\s\S]*?<Globe/)
  assert.match(toolHostProvider, /<Globe[\s\S]*?data-browser-activity-icon="fallback"/)
  assert.match(
    renderableFaviconHook,
    /ensureFaviconDataUri\(rawFavicon, preferredPixelSize\)\.then\(\(resolved\) => \{[\s\S]*?setFailedRawFavicon\(rawFavicon\)/,
  )
  assert.match(codexRunner, /browserHarnessRpcRequest\([\s\S]*?'browser_active_target'/)
  assert.match(browserHarnessService, /case 'browser_active_target':/)
  assert.match(browserTabsOperation, /browserSessions\.peek\(context\)/)
  assert.match(browserTabsOperation, /tabRowForSessionPage\(activePage, true\)/)
})
