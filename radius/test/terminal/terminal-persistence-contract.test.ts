import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const viewsPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/use-terminal-views.ts',
)
const viewRetentionPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-view-retention.ts',
)
const sessionLifecyclePath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-session-lifecycle.ts',
)
const terminalContractsPath = join(
  import.meta.dirname,
  '../../src/shared/terminal/contracts.ts',
)
const terminalServicePath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-service.ts',
)
const terminalTabsHookPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/use-terminal-tabs.ts',
)
const dockStorePath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-dock-store.ts',
)
const chatProjectTerminalDockPath = join(
  import.meta.dirname,
  '../../src/renderer/features/chat/hooks/use-chat-project-terminal-dock.ts',
)
const newtabPagePath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/NewTab.tsx',
)
const tabDestroyedCleanupPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/state/tab-destroyed-cleanup.ts',
)

test('terminal surfaces detach on unmount instead of disposing Ghostty', async () => {
  const viewsSource = await readFile(viewsPath, 'utf8')
  const retentionSource = await readFile(viewRetentionPath, 'utf8')

  assert.doesNotMatch(
    viewsSource,
    /terminal\.dispose\(\)/,
    'the mount/unmount hook must never dispose retained Ghosttys — tab switches unmount the dock and scrollback must survive',
  )
  assert.match(
    viewsSource,
    /view\.host\.remove\(\)/,
    'unmount should detach the retained DOM host so the same Ghostty view reattaches on remount',
  )
  assert.match(
    retentionSource,
    /terminal\.dispose\(\)/,
    'only the retention registry disposes Ghostty views, when their lease is released',
  )
  assert.match(
    viewsSource,
    /view\.startedSessionKey === sessionKey[\s\S]*'running'[\s\S]*'starting'/,
    'remounting against a still-running session should reattach without reset or replay',
  )
})

test('renderer destruction releases one view lease rather than killing the shared PTY', async () => {
  const lifecycleSource = await readFile(sessionLifecyclePath, 'utf8')
  const viewsSource = await readFile(viewsPath, 'utf8')
  const cleanupSource = await readFile(tabDestroyedCleanupPath, 'utf8')
  const contractsSource = await readFile(terminalContractsPath, 'utf8')
  const serviceSource = await readFile(terminalServicePath, 'utf8')

  assert.match(
    lifecycleSource,
    /record\.browserTabs\.size === 0\) killTerminalSession\(sessionKey, request\.ownerId\)/,
    'the view lease must release when no browser tab references it',
  )
  assert.match(
    lifecycleSource,
    /window\.browserShell\.terminal\.stop\(\{ terminalId: record\.terminalId, ownerId \}\)/,
    'main must receive the lease rather than a blanket process kill',
  )
  assert.match(
    lifecycleSource,
    /disposeRetainedTerminalView\(record\.retainKey\)/,
    'release only the closed view',
  )
  assert.match(
    viewsSource,
    /registerTerminalSessionOwner\(sessionKey, browserTabId, \{/,
    'every surface that starts or reattaches a session must register its tab as an owner',
  )
  assert.match(
    contractsSource,
    /TERMINAL_STOP_SESSION_CHANNEL[\s\S]*stopSession: \(request: BrowserShellTerminalStopSessionRequest\)/,
    'the terminal API must expose session-keyed stop for starts that resolve after renderer teardown',
  )
  assert.match(
    serviceSource,
    /stopSession\(request: BrowserShellTerminalStopSessionRequest\)[\s\S]*buildTerminalSessionKey[\s\S]*this\.sessionIdByKey\.get\(key\)/,
    'main process cleanup must stop by normalized terminal session key, not only by renderer-known terminal id',
  )
  assert.match(
    lifecycleSource,
    /window\.browserShell\.terminal\.stopSession\(record\.request\)/,
    'killing a session before terminal.start resolves must still stop the main-process pty by session request',
  )
  assert.match(
    viewsSource,
    /!setTerminalSessionTerminalId\(sessionKey, response\.snapshot\.id, view\.ownerId\)[\s\S]*terminal\.stop\(\{ terminalId: response\.snapshot\.id, ownerId: view\.ownerId \}\)/,
    'a late successful terminal.start response for an already-killed session must be stopped immediately',
  )
  assert.match(
    cleanupSource,
    /addEventListener\('destroyed'/,
    'tab cleanups must key off webContents destruction (tear-out to another window is not a close)',
  )
})

test('terminal tab close decisions use current store state', async () => {
  const tabsHookSource = await readFile(terminalTabsHookPath, 'utf8')
  const viewsSource = await readFile(viewsPath, 'utf8')

  assert.doesNotMatch(
    tabsHookSource,
    /if \(tabs\.length <= 1\)/,
    'closing terminal tabs must not branch on a stale render-time tabs snapshot',
  )
  assert.match(
    tabsHookSource,
    /const next = getTerminalTabCloseState\(current\.tabs, current\.activeInstanceId, tab\.instanceId\)[\s\S]*if \(next\.shouldHide\)/,
    'the hide-vs-close decision should come from the current store entry inside the updater',
  )
  assert.match(
    viewsSource,
    /containerRefCallbacksRef\.current\.delete\(instanceId\)/,
    'explicit terminal tab close should prune cached ref callbacks for that terminal instance',
  )
})

test('dock open state and tab list persist across browser-tab switches', async () => {
  const dockStoreSource = await readFile(dockStorePath, 'utf8')
  const chatDockSource = await readFile(chatProjectTerminalDockPath, 'utf8')

  assert.match(
    dockStoreSource,
    /createExternalStore/,
    'dock UI state must live in a module store, not component state, to survive unmounts',
  )
  assert.match(
    chatDockSource,
    /registerTabDestroyedCleanup\([\s\S]*evictTerminalDockState/,
    'persisted dock state must be evicted when the owning browser tab closes',
  )
  assert.doesNotMatch(
    chatDockSource,
    /useState\(false\)|useState\(DEFAULT_PROJECT_TERMINAL_HEIGHT_PX\)/,
    'dock open/height must not be component-local state',
  )
})

test('the newtab terminal scope is stable per browser tab', async () => {
  const newtabSource = await readFile(newtabPagePath, 'utf8')

  assert.match(
    newtabSource,
    /`newtab-terminal-tab-\$\{tab\.browserTabId\}`/,
    'the newtab terminal scope must be keyed by tab so remounts reattach the same ptys',
  )
  assert.match(newtabSource, /fallbackTerminalId/)
  assert.match(newtabSource, /tab\.browserTabId !== null/)
})
