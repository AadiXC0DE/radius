import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const servicePath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-service.ts',
)
const sessionPath = join(
  import.meta.dirname,
  '../../src/main/lib/terminal/terminal-session.ts',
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

test('terminal toggle shortcut is registered', async () => {
  const source = await readFile(shortcutsPath, 'utf8')

  assert.match(source, /'terminal\.toggle'/)
  assert.match(source, /accelerator: 'Control\+`'/)
})
