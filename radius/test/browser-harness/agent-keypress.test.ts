import test from 'node:test'
import assert from 'node:assert/strict'

import { classifyBrowserShortcut } from '../../src/main/features/browser-harness/page-session/browser-shortcuts.ts'
import {
  pressKeyForAgent,
  takeAgentKeyNotes,
  type AgentKeypressDeps,
} from '../../src/main/features/browser-harness/page-session/agent-keypress.ts'
import type { KeyEffectReading } from '../../src/main/features/browser-harness/page-session/key-effect-probe.ts'
import type { BrowserPageKeypressInput } from '../../src/main/features/browser-harness/page-session/types.ts'

test('classifies browser shortcuts per platform', () => {
  const mac = (key: string, ...modifiers: string[]) => classifyBrowserShortcut(key, modifiers, 'darwin')
  const linux = (key: string, ...modifiers: string[]) => classifyBrowserShortcut(key, modifiers, 'linux')

  assert.equal(mac('t', 'meta')?.kind, 'reserved')
  assert.equal(mac('w', 'meta')?.kind, 'reserved')
  assert.equal(mac('T', 'meta', 'shift')?.kind, 'reserved')
  assert.equal(mac('3', 'meta')?.kind, 'reserved')
  assert.equal(mac('Tab', 'control')?.kind, 'reserved')
  assert.equal(mac('ArrowRight', 'meta', 'alt')?.kind, 'reserved')
  assert.equal(mac('q', 'meta')?.kind, 'reserved')

  assert.deepEqual(mac('[', 'meta'), { kind: 'browser-action', label: 'Cmd+[', action: 'back' })
  assert.deepEqual(mac(']', 'meta'), { kind: 'browser-action', label: 'Cmd+]', action: 'forward' })
  assert.equal(mac('r', 'meta')?.kind, 'browser-action')
  assert.equal(mac('R', 'meta', 'shift')?.kind, 'browser-action')
  assert.equal(mac('F5')?.kind, 'browser-action')

  assert.equal(mac('-', 'meta')?.kind, 'unsupported')
  assert.equal(mac('=', 'meta')?.kind, 'unsupported')
  assert.equal(mac('0', 'meta')?.kind, 'unsupported')
  assert.equal(mac('l', 'meta')?.kind, 'unsupported')
  assert.equal(mac('f', 'meta')?.kind, 'unsupported')

  // Page and editing shortcuts are not browser shortcuts.
  for (const [key, ...modifiers] of [['a', 'meta'], ['c', 'meta'], ['v', 'meta'], ['Enter', 'meta'], ['k', 'meta'], ['ArrowLeft', 'meta'], ['ArrowLeft', 'alt'], ['t', 'control'], ['Enter']]) {
    assert.equal(mac(key, ...modifiers), null, `${modifiers.join('+')}+${key}`)
  }

  // Elsewhere the primary modifier is Control, and Alt+arrows navigate history.
  assert.equal(linux('t', 'control')?.kind, 'reserved')
  assert.equal(linux('t', 'meta'), null)
  assert.equal(linux('ArrowLeft', 'alt')?.kind, 'browser-action')
  assert.equal(linux('PageDown', 'control')?.kind, 'reserved')
  assert.equal(linux('-', 'control')?.kind, 'unsupported')
})

type FakeWc = {
  id: number
  url: string
  loading: boolean
  reloads: number
  backs: number
  canGoBack: boolean
  getURL(): string
  isLoading(): boolean
  isDestroyed(): boolean
  reload(): void
  navigationHistory: { canGoBack(): boolean; canGoForward(): boolean; goBack(): void; goForward(): void }
}

let nextId = 1000

function fakeWc(): FakeWc {
  const wc: FakeWc = {
    id: nextId++,
    url: 'https://example.test/a',
    loading: false,
    reloads: 0,
    backs: 0,
    canGoBack: true,
    getURL: () => wc.url,
    isLoading: () => wc.loading,
    isDestroyed: () => false,
    reload: () => { wc.reloads += 1 },
    navigationHistory: {
      canGoBack: () => wc.canGoBack,
      canGoForward: () => false,
      goBack: () => { wc.backs += 1 },
      goForward: () => {},
    },
  }
  return wc
}

function fakeSession(readings: Array<Partial<KeyEffectReading> | null>, options: { installFails?: boolean } = {}) {
  const pressed: BrowserPageKeypressInput[] = []
  let reads = 0
  const session: NonNullable<AgentKeypressDeps['session']> = {
    dispatchKeypress: async (input: BrowserPageKeypressInput) => { pressed.push(input) },
    evaluatePageFunction: async (source: unknown) => {
      if (String(source).includes('MutationObserver')) {
        if (options.installFails) throw new Error('no document')
        return true
      }
      const reading = readings[Math.min(reads, readings.length - 1)]
      reads += 1
      return reading === null ? null : { sawKeydown: true, handled: false, inFrame: false, changes: [], ...reading }
    },
    waitForLoadState: async () => {},
  }
  return { session, pressed, reads: () => reads }
}

const noSleep = async () => {}

async function press(wc: FakeWc, session: NonNullable<AgentKeypressDeps['session']>, key: string, modifiers: BrowserPageKeypressInput['modifiers']) {
  return pressKeyForAgent(wc as never, { key, modifiers }, { session, sleep: noSleep, platform: 'darwin' })
}

test('plain keys are dispatched without probing', async () => {
  const wc = fakeWc()
  const { session, pressed, reads } = fakeSession([])
  assert.equal(await press(wc, session, 'Enter', []), undefined)
  assert.equal(await press(wc, session, 'A', ['shift']), undefined)
  assert.equal(pressed.length, 2)
  assert.equal(reads(), 0)
})

test('a reserved browser shortcut is refused before dispatch with the API to use', async () => {
  const wc = fakeWc()
  const { session, pressed } = fakeSession([])
  await assert.rejects(press(wc, session, 't', ['meta']), /Cmd\+T is a browser shortcut that never reaches the page.*browser\.tabs\.open/)
  await assert.rejects(press(wc, session, 'w', ['meta']), /browser\.tabs\.release/)
  assert.equal(pressed.length, 0)
})

test('zoom the page does not handle fails with guidance; zoom the page handles passes', async () => {
  const wc = fakeWc()
  const ignored = fakeSession([{}])
  await assert.rejects(press(wc, ignored.session, '-', ['meta']), /Cmd\+- is a browser shortcut and the page did not handle it.*zoom/i)
  assert.equal(ignored.pressed.length, 1, 'the page got the key first')

  const handled = fakeSession([{ handled: true }])
  assert.deepEqual(await press(wc, handled.session, '-', ['meta']), { effect: 'handled' })
})

test('back and reload run as browser actions only when the page leaves the key alone', async () => {
  const wc = fakeWc()
  const back = await press(wc, fakeSession([{}]).session, '[', ['meta'])
  assert.equal(back?.effect, 'browser')
  assert.equal(back?.browserAction, 'back')
  assert.equal(wc.backs, 1)

  const reload = await press(wc, fakeSession([{}]).session, 'r', ['meta'])
  assert.equal(reload?.effect, 'browser')
  assert.equal(wc.reloads, 1)

  const pageOwned = await press(wc, fakeSession([{ handled: true }]).session, 'r', ['meta'])
  assert.equal(pageOwned?.effect, 'handled')
  assert.equal(wc.reloads, 1)

  wc.canGoBack = false
  const noHistory = await press(wc, fakeSession([{}]).session, '[', ['meta'])
  assert.equal(noHistory?.effect, 'none')
  assert.match(noHistory?.note ?? '', /no back history/)
  takeAgentKeyNotes(wc.id)
})

test('a browser action is not run when the probe cannot see the key', async () => {
  const wc = fakeWc()
  const outcome = await press(wc, fakeSession([{ sawKeydown: false, inFrame: true }]).session, 'r', ['meta'])
  assert.equal(outcome?.effect, 'unknown')
  assert.match(outcome?.note ?? '', /iframe.*tab\.reload\(\)/)
  assert.equal(wc.reloads, 0)
  takeAgentKeyNotes(wc.id)
})

test('a modified key that changes nothing is reported, after a second look', async () => {
  const wc = fakeWc()
  const { session, reads } = fakeSession([{}, {}])
  const outcome = await press(wc, session, 'k', ['meta'])
  assert.equal(outcome?.effect, 'none')
  assert.match(outcome?.note ?? '', /Cmd\+K had no visible effect/)
  assert.equal(reads(), 2)
  assert.deepEqual(takeAgentKeyNotes(wc.id), [outcome?.note])
  assert.deepEqual(takeAgentKeyNotes(wc.id), [])
})

test('a late change counts as an effect', async () => {
  const wc = fakeWc()
  const outcome = await press(wc, fakeSession([{}, { changes: ['dom'] }]).session, 'k', ['meta'])
  assert.deepEqual(outcome, { effect: 'changed', changes: ['dom'] })
  assert.deepEqual(takeAgentKeyNotes(wc.id), [])
})

test('copy is an effect through the clipboard event', async () => {
  const wc = fakeWc()
  const outcome = await press(wc, fakeSession([{ changes: ['clipboard'] }]).session, 'c', ['meta'])
  assert.deepEqual(outcome, { effect: 'changed', changes: ['clipboard'] })
})

test('a press that navigated away is a change, not an unreadable page', async () => {
  const wc = fakeWc()
  const { session } = fakeSession([null])
  session.dispatchKeypress = async () => { wc.url = 'https://example.test/b' }
  const outcome = await press(wc, session, 'Enter', ['meta'])
  assert.deepEqual(outcome, { effect: 'changed', changes: ['navigation'] })
})

test('when the probe cannot be installed the press still goes through and is reported as unknown', async () => {
  const wc = fakeWc()
  const { session, pressed } = fakeSession([], { installFails: true })
  const outcome = await press(wc, session, 'k', ['meta'])
  assert.equal(pressed.length, 1)
  assert.equal(outcome?.effect, 'unknown')
  takeAgentKeyNotes(wc.id)
})

test('an unsupported shortcut still fails when unrelated page changes happened', async () => {
  const wc = fakeWc()
  await assert.rejects(press(wc, fakeSession([{ changes: ['dom'] }]).session, '-', ['meta']), /zoom/i)
  await assert.rejects(press(wc, fakeSession([{ changes: ['dom', 'scroll'] }]).session, 'l', ['meta']), /tab\.goto/)
})

test('a stopped agent does not navigate for a shortcut', async () => {
  const wc = fakeWc()
  const { session } = fakeSession([{}])
  await assert.rejects(
    pressKeyForAgent(wc as never, { key: 'r', modifiers: ['meta'] }, {
      session,
      sleep: noSleep,
      platform: 'darwin',
      assertCanNavigate: () => { throw new Error('Browser input scope ended') },
    }),
    /scope ended/,
  )
  assert.equal(wc.reloads, 0)
})

test('a rejected press still removes the probe', async () => {
  const wc = fakeWc()
  const sources: string[] = []
  const { session } = fakeSession([{}])
  const evaluate = session.evaluatePageFunction
  session.evaluatePageFunction = async (source: unknown, ...rest: never[]) => { sources.push(String(source)); return evaluate(source as never, ...rest) }
  session.dispatchKeypress = async () => { throw new Error('Pending input was canceled before dispatch') }
  await assert.rejects(press(wc, session, 'k', ['meta']), /canceled/)
  assert.equal(sources.length, 2)
  assert.match(sources[1], /probe\.dispose\(\)/)
})

test('presses on one tab run one at a time', async () => {
  const wc = fakeWc()
  const order: string[] = []
  const { session } = fakeSession([{ changes: ['dom'] }])
  session.dispatchKeypress = async (input: BrowserPageKeypressInput) => { order.push(`press ${input.key}`) }
  const slowSleep = async () => { order.push('wait'); await new Promise((resolve) => setTimeout(resolve, 5)) }
  const deps = { session, sleep: slowSleep, platform: 'darwin' as const }
  await Promise.all([
    pressKeyForAgent(wc as never, { key: 'k', modifiers: ['meta'] }, deps),
    pressKeyForAgent(wc as never, { key: 'j', modifiers: ['meta'] }, deps),
  ])
  assert.deepEqual(order, ['press k', 'wait', 'press j', 'wait'])
})
