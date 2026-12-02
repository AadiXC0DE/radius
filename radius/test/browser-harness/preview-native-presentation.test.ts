import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

import type { RadiusAgentHostBrowserHarnessContext } from '../../src/shared/agent-runtime/agent-host-contracts.ts'
import * as contracts from '../../src/shared/browser-harness/preview-contracts.ts'
import {
  PreviewVisibilityWatcher,
  type AgentBrowserPreviewDeps,
  type PreviewVisibilityWatcherDeps,
} from '../../src/main/features/browser-harness/preview/agent-browser-preview-scheduler.ts'

const context = {
  identity: { conversationId: 'preview-conversation' },
  controlLease: { requestId: 'request', turnId: 'turn', token: 'token' },
} as RadiusAgentHostBrowserHarnessContext

/** Load the production wiring with fake Electron surfaces, not a second visibility model. */
function harness({ ownerInitiallyPresent = true } = {}) {
  let visible = false
  let ownerPresent = ownerInitiallyPresent
  let destroyed = false
  let tick = () => {}
  let deps!: AgentBrowserPreviewDeps
  const events: Array<{ channel: string; payload: unknown }> = []
  const listeners = new Set<() => void>()
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 616, height: 778 }),
    toJPEG: () => Buffer.from('jpeg'),
  }
  const wc = {
    id: 7, isDestroyed: () => destroyed, capturePage: async () => image,
    getURL: () => 'https://example.com/', getTitle: () => 'Agent page',
  }
  let sender = { id: 10 }
  const listenerOwners = new Map<() => void, unknown>()
  const source = readFileSync(new URL('../../src/main/features/browser-harness/preview/agent-browser-preview.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} as typeof import('../../src/main/features/browser-harness/preview/agent-browser-preview.ts') }
  const imports: Record<string, unknown> = {
    electron: { webContents: { fromId: () => destroyed ? null : wc } },
    '@shared/browser-harness/preview-contracts': contracts,
    '@main/features/native-shell/native-browser-shell': {
      getNativeBrowserShellCursorPresentation: () => ownerPresent
        ? { sender, viewport: visible ? { width: 616, height: 778 } : null }
        : null,
      subscribeNativeBrowserShellPresentation: (actualSender: unknown, listener: () => void) => {
        assert.equal(actualSender, sender)
        listeners.add(listener)
        listenerOwners.set(listener, actualSender)
        return () => { listeners.delete(listener); listenerOwners.delete(listener) }
      },
    },
    '../rpc/browser-harness-turn-registry.ts': {
      getBrowserHarnessTurn: () => ({ webContents: { send: (channel: string, payload: unknown) => events.push({ channel, payload }) } }),
    },
    '../session/index.ts': { browserSessions: { peek: () => ({ activePage: { isLive: () => true, wc } }) } },
    './agent-browser-preview-scheduler.ts': {
      AgentBrowserPreviewScheduler: class {
        constructor(value: AgentBrowserPreviewDeps) { deps = value }
        end() {}
      },
      PreviewVisibilityWatcher: class extends PreviewVisibilityWatcher {
        constructor(value: PreviewVisibilityWatcherDeps) {
          super({ ...value, setInterval: callback => { tick = callback; return 1 }, clearInterval: () => { tick = () => {} } })
        }
      },
    },
  }
  new Function('require', 'module', 'exports', executable)((id: string) => {
    assert.ok(Object.hasOwn(imports, id), `Unexpected dependency: ${id}`)
    return imports[id]
  }, module, module.exports)
  return {
    listeners,
    events,
    tick: () => tick(),
    destroy: () => { destroyed = true },
    attachOwner: () => { ownerPresent = true },
    moveOwner: () => { sender = { id: sender.id + 1 } },
    present: (value: boolean) => { visible = value; for (const listener of [...listeners]) if (listenerOwners.get(listener) === sender) listener() },
    frame: async () => {
      const capture = await deps.capture(context)
      assert.ok(capture)
      deps.sendFrame(context.controlLease!, { ...capture, conversationId: 'preview-conversation', requestId: 'request', turnId: 'turn', sequence: 1 })
      return capture
    },
    end: () => module.exports.endAgentBrowserPreview(context.controlLease),
    visibility: () => events.filter(event => event.channel === contracts.BROWSER_HARNESS_PREVIEW_VISIBILITY_EVENT)
      .map(event => (event.payload as contracts.BrowserHarnessPreviewVisibility).targetVisible),
  }
}

test('returning to an adjacent split pane hides its cached PiP before the 250 ms poll', async () => {
  const h = harness()
  await h.frame()
  assert.deepEqual(h.visibility(), [])
  h.present(true)
  // No poll or new capture: native presentation itself must hide the tile.
  assert.deepEqual(h.visibility(), [true])
  h.present(true)
  assert.deepEqual(h.visibility(), [true], 'duplicate geometry notifications do not resend')
  h.end()
})

test('transient unavailable geometry cannot immediately reopen a hidden preview', async () => {
  const h = harness()
  await h.frame()
  h.present(true)
  h.present(false)
  h.present(true)
  assert.deepEqual(h.visibility(), [true])
  h.present(false)
  h.tick()
  assert.deepEqual(h.visibility(), [true, false], 'the existing poll still handles leaving the screen')
  h.end()
})

test('an initially null native presentation is retried after its off-screen owner attaches', async () => {
  const h = harness({ ownerInitiallyPresent: false })
  const first = await h.frame()
  assert.equal(first.targetVisible, false)
  assert.equal(h.listeners.size, 0)
  h.attachOwner()
  h.tick()
  assert.equal(h.listeners.size, 1, 'an unavailable owner must not be cached as a subscribed no-op')
  assert.deepEqual(h.visibility(), [])
  h.present(true)
  assert.deepEqual(h.visibility(), [true], 'the actual visibility notification hides the tile without another poll')
  h.end()
})

test('a new frame also retries an initially missing native presentation owner', async () => {
  const h = harness({ ownerInitiallyPresent: false })
  await h.frame()
  h.attachOwner()
  await h.frame()
  assert.equal(h.listeners.size, 1)
  h.present(true)
  assert.deepEqual(h.visibility(), [true])
  h.end()
})

test('ending a turn releases native presentation subscriptions and ignores late callbacks', async () => {
  const h = harness()
  await h.frame()
  assert.equal(h.listeners.size, 1)
  const late = [...h.listeners][0]!
  h.end()
  assert.equal(h.listeners.size, 0)
  h.present(true)
  late()
  assert.deepEqual(h.visibility(), [])
})

test('a destroyed preview target releases its native presentation subscription', async () => {
  const h = harness()
  await h.frame()
  assert.equal(h.listeners.size, 1)
  h.destroy()
  h.tick()
  assert.equal(h.listeners.size, 0)
  h.end()
})

test('repeated frames reuse one presentation subscription for the same target', async () => {
  const h = harness()
  await h.frame()
  await h.frame()
  assert.equal(h.listeners.size, 1)
  h.present(true)
  assert.deepEqual(h.visibility(), [true])
  h.end()
  assert.equal(h.listeners.size, 0)
})

test('an unscaled narrow capture keeps its actual dimensions instead of being stretched', async () => {
  const h = harness()
  const frame = await h.frame()
  assert.deepEqual({ width: frame.width, height: frame.height }, { width: 616, height: 778 })
  h.end()
})

for (const refresh of ['poll', 'frame'] as const) {
  test(`a target moved to another window rebinds on the next ${refresh}`, async () => {
    const h = harness()
    await h.frame()
    const stale = [...h.listeners][0]!
    h.moveOwner()
    if (refresh === 'poll') h.tick()
    else await h.frame()
    assert.equal(h.listeners.size, 1)
    assert.equal(h.listeners.has(stale), false)
    h.present(true)
    assert.deepEqual(h.visibility(), [true])
    stale()
    assert.deepEqual(h.visibility(), [true], 'old-owner callbacks cannot publish stale state')
    h.end()
    assert.equal(h.listeners.size, 0)
  })
}
