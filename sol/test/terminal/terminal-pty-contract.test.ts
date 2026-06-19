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
    /list\(request: BrowserShellTerminalListRequest \| null = \{\}\): BrowserShellTerminalSnapshot\[\] \{[\s\S]*?\n  \}/,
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

  assert.match(
    source,
    /terminalDataChannel/,
    'terminal output channel should be raw PTY data',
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
