import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { TerminalCwdOscTracker } from '../../src/main/lib/terminal/terminal-cwd-integration.ts'

const servicePath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-service.ts',
)
const sessionPath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-session.ts',
)
const ipcPath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-ipc.ts',
)
const preloadPath = join(
  import.meta.dirname,
  '../../src/preload/lib/browser-shell.ts',
)
const cwdIntegrationPath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-cwd-integration.ts',
)
const contractsPath = join(
  import.meta.dirname,
  '../../src/shared/terminal/contracts.ts',
)
const shortcutsPath = join(
  import.meta.dirname,
  '../../src/shared/shortcuts/contracts.ts',
)

test('terminal service uses node-pty instead of child_process pipes', async () => {
  const source = await readFile(servicePath, 'utf8')
  const sessionSource = await readFile(sessionPath, 'utf8')

  assert.match(
    sessionSource,
    /from 'node-pty'/,
    'terminal session should spawn a real pseudo-terminal',
  )
  assert.match(
    sessionSource,
    /spawnPty\(/,
    'terminal session should create sessions with node-pty spawn',
  )
  assert.match(
    source,
    /new BrowserShellTerminalSession/,
    'terminal service should route session creation through the session abstraction',
  )
  assert.doesNotMatch(
    `${source}\n${sessionSource}`,
    /node:child_process|ChildProcess|stdio: \['pipe', 'pipe', 'pipe'\]/,
    'terminal implementation must not use piped child_process output',
  )
})

test('terminal service list tolerates null IPC payloads', async () => {
  const source = await readFile(servicePath, 'utf8')
  const listMethod = source.match(
    /list\(request: BrowserShellTerminalListRequest \| null = \{\}\): BrowserShellTerminalSnapshot\[\] \{[\s\S]*?\n\s{2}\}/,
  )?.[0] ?? ''

  assert.match(
    listMethod,
    /list\(request: BrowserShellTerminalListRequest \| null = \{\}\)/,
    'terminal list should accept null because Electron IPC can deliver missing optional args as null',
  )
  assert.match(
    listMethod,
    /const filters = request \?\? \{\}/,
    'terminal list should normalize null payloads before reading filter fields',
  )
  assert.doesNotMatch(
    listMethod,
    /request\.conversationId/,
    'terminal list must not read optional filters directly from a possibly-null request',
  )
})

test('terminal contracts expose raw data and replay state', async () => {
  const source = await readFile(contractsPath, 'utf8')
  const sessionSource = await readFile(sessionPath, 'utf8')
  const ipcSource = await readFile(ipcPath, 'utf8')
  const preloadSource = await readFile(preloadPath, 'utf8')

  assert.match(
    source,
    /terminalDataChannel/,
    'terminal output channel should be raw PTY data',
  )
  assert.match(
    sessionSource,
    /webContents\.getAllWebContents\(\)[\s\S]*target\.send\(channel, payload\)/,
    'terminal output must broadcast to contentview webContents, not only BrowserWindow renderers, so fullscreen terminal pages receive live PTY data',
  )
  assert.match(
    sessionSource,
    /terminalEventSubscribers[\s\S]*for \(const target of subscribers\) targets\.add\(target\)[\s\S]*target\.send\(channel, payload\)/,
    'terminal output should include explicit contentview subscribers when native guest webContents are not reachable through window broadcasts',
  )
  assert.match(
    sessionSource,
    /export function subscribeTerminalEvent\(channel: string, target: WebContents\): void/,
    'terminal sessions should expose explicit subscription registration for contentview terminal renderers',
  )
  assert.match(
    source,
    /TERMINAL_EVENT_SUBSCRIBE_CHANNEL[\s\S]*TERMINAL_EVENT_UNSUBSCRIBE_CHANNEL/,
    'terminal contracts should expose renderer event subscription channels',
  )
  assert.match(
    ipcSource,
    /TERMINAL_EVENT_SUBSCRIBE_CHANNEL[\s\S]*subscribeTerminalEvent\(request\.channel, event\.sender\)/,
    'terminal IPC should register the subscribing renderer webContents as a direct event target',
  )
  assert.match(
    preloadSource,
    /retainTerminalEventSubscription[\s\S]*ipcRenderer\.send\(TERMINAL_EVENT_SUBSCRIBE_CHANNEL, \{ channel \}\)[\s\S]*onData:[\s\S]*const releaseSubscription = retainTerminalEventSubscription\(channel\)[\s\S]*ipcRenderer\.on\(channel, handler\)/,
    'preload terminal onData should retain a direct main-process event subscription while listeners are attached',
  )
  assert.match(
    preloadSource,
    /onState:[\s\S]*const releaseSubscription = retainTerminalEventSubscription\(channel\)[\s\S]*ipcRenderer\.on\(channel, handler\)/,
    'preload terminal onState should retain a direct main-process event subscription while listeners are attached',
  )
  assert.match(
    source,
    /BrowserShellTerminalDataEvent[\s\S]*data: string/,
    'terminal data events should carry raw data chunks',
  )
  assert.match(
    source,
    /interface BrowserShellTerminalApi[\s\S]*start:[\s\S]*write:[\s\S]*resize:[\s\S]*stop:[\s\S]*list:[\s\S]*onData:[\s\S]*onState:/,
    'shared contracts should expose one preload terminal API interface',
  )
  assert.match(
    source,
    /success: true; snapshot: BrowserShellTerminalSnapshot; replayData: string/,
    'start should return replayData for reattaching to an existing PTY',
  )
  assert.match(
    source,
    /terminalInstanceId\?: string/,
    'start should accept an optional terminal instance id for multiple PTYs in one project',
  )
  assert.match(
    source,
    /terminalInstanceId: string/,
    'snapshots should report the terminal instance id they belong to',
  )
  assert.doesNotMatch(
    source,
    /BrowserShellTerminalOutputEntry|outputTail|echo\?:/,
    'terminal contracts should not expose the old React log or echo semantics',
  )
})

test('terminal session tracks shell cwd from OSC 7 state reports', async () => {
  const source = await readFile(sessionPath, 'utf8')
  const cwdIntegrationSource = await readFile(cwdIntegrationPath, 'utf8')

  assert.match(
    source,
    /createCwdIntegrationCommand/,
    'terminal session should install shell integration for cwd reporting',
  )
  assert.match(
    cwdIntegrationSource,
    /CWD_OSC_PATTERN/,
    'terminal session should parse OSC 7 cwd reports from PTY data',
  )
  const cwdReports: string[] = []
  const tracker = new TerminalCwdOscTracker()
  tracker.consume('\x1b]7;file://localhost/Users/example/project\x07', (cwd) => cwdReports.push(cwd))
  tracker.consume('\x1b]7;file://localhost/Users/example/split', (cwd) => cwdReports.push(cwd))
  tracker.consume('/nested\x07', (cwd) => cwdReports.push(cwd))
  assert.deepEqual(cwdReports, [
    '/Users/example/project',
    '/Users/example/split/nested',
  ])
  assert.match(
    source,
    /this\.snapshot\.cwd = cwd[\s\S]*terminalStateChannel\(this\.snapshot\.id\)/,
    'cwd changes should update the snapshot and broadcast terminal state',
  )
  assert.match(
    cwdIntegrationSource,
    /TerminalStartupIntegrationOutputFilter/,
    'cwd shell integration setup should be hidden from visible terminal output',
  )
  assert.match(
    source,
    /removeSetupOutput\(data\)/,
    'startup integration output should be filtered before replay and broadcast',
  )
})

test('terminal toggle shortcut is registered', async () => {
  const source = await readFile(shortcutsPath, 'utf8')

  assert.match(source, /'terminal\.toggle'/)
  assert.match(source, /accelerator: 'Control\+`'/)
})
