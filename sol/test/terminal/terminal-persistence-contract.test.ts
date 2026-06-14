import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const xtermViewsPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/use-terminal-xterm-views.ts',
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
const startChatSurfacePath = join(
  import.meta.dirname,
  '../../src/renderer/features/shell/components/start-chat-split-surface.tsx',
)
const tabDestroyedCleanupPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/state/tab-destroyed-cleanup.ts',
)

test('terminal surfaces detach on unmount instead of disposing the xterm', async () => {
  const xtermSource = await readFile(xtermViewsPath, 'utf8')
  const retentionSource = await readFile(viewRetentionPath, 'utf8')

  assert.doesNotMatch(
    xtermSource,
    /terminal\.dispose\(\)/,
    'the mount/unmount hook must never dispose retained xterms — tab switches unmount the dock and scrollback must survive',
  )
  assert.match(
    xtermSource,
    /view\.host\.remove\(\)/,
    'unmount should detach the retained DOM host so the same xterm reattaches on remount',
  )
  assert.match(
    retentionSource,
    /terminal\.dispose\(\)/,
    'only the retention registry disposes xterms, when the session itself ends',
  )
  assert.match(
    xtermSource,
    /view\.startedSessionKey === sessionKey[\s\S]*'running'[\s\S]*'starting'/,
    'remounting against a still-running session should reattach without reset or replay',
  )
})

test('pty sessions are killed when their last owning browser tab closes', async () => {
  const lifecycleSource = await readFile(sessionLifecyclePath, 'utf8')
  const xtermSource = await readFile(xtermViewsPath, 'utf8')
  const cleanupSource = await readFile(tabDestroyedCleanupPath, 'utf8')
  const contractsSource = await readFile(terminalContractsPath, 'utf8')
  const serviceSource = await readFile(terminalServicePath, 'utf8')

  assert.match(
    lifecycleSource,
    /owners\.size === 0\) killTerminalSession/,
    'a session must stop when no open browser tab references it',
  )
  assert.match(
    lifecycleSource,
    /window\.browserShell\.terminal\.stop\(\{ terminalId \}\)/,
    'killing a session must stop the main-process pty, not just the renderer view',
  )
  assert.match(
    lifecycleSource,
    /disposeRetainedTerminalViewsForSession\(sessionKey\)/,
    'killing a session must also drop its retained xterm views',
  )
  assert.match(
    xtermSource,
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
    /window\.browserShell\.terminal\.stopSession\(record\.stopSessionRequest\)/,
    'killing a session before terminal.start resolves must still stop the main-process pty by session request',
  )
  assert.match(
    xtermSource,
    /!setTerminalSessionTerminalId\(sessionKey, response\.snapshot\.id\)[\s\S]*terminal\.stop\(\{ terminalId: response\.snapshot\.id \}\)/,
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
  const xtermSource = await readFile(xtermViewsPath, 'utf8')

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
    xtermSource,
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
  const startChatSource = await readFile(startChatSurfacePath, 'utf8')

  assert.match(
    startChatSource,
    /`newtab-terminal-tab-\$\{browserTabId\}`/,
    'the newtab terminal scope must be keyed by tab so remounts reattach the same ptys',
  )
  assert.doesNotMatch(
    startChatSource,
    /newtab-terminal-\$\{crypto\.randomUUID\(\)\}/,
    'a per-mount random scope orphans a running pty on every tab switch',
  )
})
