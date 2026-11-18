import test from 'node:test'
import assert from 'node:assert/strict'
import type { WebContents } from 'electron'

import { createAutofillFacades } from '../../src/main/features/browser-harness/user-runtime/facades/autofill.ts'
import { BROWSER_RUN_TAB_CAPABILITIES } from '../../src/main/features/browser-harness/user-runtime/capabilities.ts'

const unavailable = { success: false, reason: 'credential_api_unavailable' }
const emptyState = { visible: false, anchor: null, suggestions: [] }
const anchor = { x: 12, y: 34, width: 180, height: 22 }
const credentials = [
  {
    id: 'opaque-password', index: 0, kind: 'password',
    label: 'private-account@example.test', sublabel: 'private-origin.test', locked: true,
  },
  {
    id: 'opaque-generated', index: 1, kind: 'generated-password',
    label: 'generated-secret-canary', sublabel: 'generated-metadata-canary', locked: true,
  },
]
const address = { id: 'address', index: 2, kind: 'address', label: 'Home', sublabel: null }
const payment = { id: 'payment', index: 3, kind: 'payment', label: 'Card', sublabel: null, locked: true }

function facades(wc: object) {
  const result = createAutofillFacades({ wc: wc as WebContents })
  return {
    autofill: result.autofill as {
      state: () => unknown
      trigger: (input?: unknown) => Promise<unknown>
      accept: (input?: unknown) => unknown
      dismiss: () => unknown
    },
    passwords: result.passwords as { fillBestMatch: (input?: unknown) => Promise<unknown> },
  }
}

test('agent popup state excludes all credential metadata while preserving address/payment state', () => {
  const nativeState = {
    visible: true, anchor,
    suggestions: [
      ...credentials, address, payment,
      { id: 'otp', index: 4, kind: 'otp', label: '123456' },
      { id: 'invalid', index: -1, kind: 'address', label: 'invalid' },
    ],
  }
  const before = structuredClone(nativeState)
  const { autofill } = facades({ _autofillState: () => nativeState })

  assert.deepEqual(autofill.state(), { visible: true, anchor, suggestions: [address, payment] })
  assert.deepEqual(nativeState, before, 'human popup state must not be mutated')
})

test('credential-only, unknown, empty, and missing native state reveal no popup metadata', () => {
  for (const suggestions of [credentials, [], [{ kind: 'future-credential', label: 'secret' }]]) {
    const { autofill } = facades({ _autofillState: () => ({ visible: true, anchor, suggestions }) })
    assert.deepEqual(autofill.state(), emptyState)
  }
  assert.deepEqual(facades({}).autofill.state(), emptyState)
})

test('credential state filtering does not read IDs, labels, indices, or lock metadata', () => {
  const suggestions = ['password', 'generated-password'].map((kind) => new Proxy({ kind }, {
    get(target, key) {
      assert.equal(key, 'kind', 'unauthorized credential property: ' + String(key))
      return target.kind
    },
  }))
  const { autofill } = facades({ _autofillState: () => ({ visible: true, anchor, suggestions }) })
  assert.deepEqual(autofill.state(), emptyState)
})

test('blocked fill/accept never inspect WebContents, resolve nodes, click, fill, or submit', async () => {
  const effects: string[] = []
  // Any access would allow page-session resolution or a native side effect.
  const wc = new Proxy({}, {
    get(_target, key) {
      effects.push(String(key))
      throw new Error('blocked API touched WebContents.' + String(key))
    },
  }) as WebContents
  const { autofill, passwords } = createAutofillFacades({
    wc,
    cursor: { move: async () => { effects.push('cursor') } },
  })
  const fill = passwords.fillBestMatch as (input?: unknown) => Promise<unknown>
  const accept = autofill.accept as (input?: unknown) => unknown
  const unreadableInput = new Proxy({}, { get() { throw new Error('must deny before reading input') } })

  for (const input of [
    undefined, null, {},
    { submit: true }, { submit: false },
    { node_id: 'stale-node', submit: true },
    { nodeId: 'other-document-node', submit: true },
    { node_id: ' ', submit: true },
    { approved: true, unlocked: true, grant: 'caller-provided', submit: true },
    unreadableInput,
  ]) {
    assert.deepEqual(await fill(input), unavailable)
  }
  for (const input of [
    undefined, null, {},
    { id: 'opaque-password' }, { id: 'opaque-generated' },
    { index: 0 }, { index: 1 }, { index: -1 },
    { id: 'address', index: 0, kind: 'address', submit: true },
    { id: 'payment', approved: true, unlocked: true },
    unreadableInput,
  ]) {
    assert.deepEqual(accept(input), unavailable)
  }
  assert.deepEqual(effects, [])
})

test('submit:true is explicitly unsupported even with a successful native fill endpoint', async () => {
  const calls: unknown[] = []
  const { passwords } = facades({
    _passwordsFillBestMatch: (input: unknown) => {
      calls.push(input)
      return { success: true, filledFields: ['username', 'password'] }
    },
  })
  assert.deepEqual(await passwords.fillBestMatch({ submit: true }), unavailable)
  assert.deepEqual(await passwords.fillBestMatch({ submit: false }), unavailable)
  assert.deepEqual(await passwords.fillBestMatch(), unavailable)
  assert.deepEqual(calls, [], 'must not silently downgrade submit:true to a native fill')
})

test('stale address/payment IDs and indices cannot accept a refreshed credential popup', () => {
  for (const previous of [address, payment]) {
    for (const credential of credentials) {
      let suggestions: object[] = [previous]
      let stateCalls = 0
      const nativeAccepts: unknown[] = []
      const { autofill } = facades({
        _autofillState: () => {
          stateCalls++
          return { visible: true, anchor, suggestions }
        },
        _autofillAccept: (input: unknown) => {
          nativeAccepts.push(input)
          return { success: true, filledFields: ['password'] }
        },
      })
      assert.deepEqual(autofill.state(), { visible: true, anchor, suggestions: [previous] })
      // The browser reuses a selector after a refresh/navigation. A client-side
      // recheck cannot close the race between that check and native accept.
      suggestions = [{ ...credential, id: previous.id, index: previous.index }]
      for (const selector of [{ id: previous.id }, { index: previous.index }, previous]) {
        assert.deepEqual(autofill.accept(selector), unavailable)
      }
      assert.equal(stateCalls, 1, 'accept must not rely on a racy state recheck')
      assert.deepEqual(nativeAccepts, [])
      assert.deepEqual(autofill.state(), emptyState)
    }
  }
})

test('credential-only trigger discloses no popup and never accepts or fills', async () => {
  const calls: string[] = []
  const { autofill } = facades({
    _autofillState: () => ({ visible: true, anchor, suggestions: credentials }),
    _autofillAccept: () => { calls.push('accept') },
    _passwordsFillBestMatch: () => { calls.push('fill') },
    sendInputEvent: () => { calls.push('input') },
  })
  assert.deepEqual(await autofill.trigger(), { shown: false, reason: 'no_suggestions' })
  assert.deepEqual(calls, [])
})

test('noncredential trigger and dismiss remain available without modifying human native methods', async () => {
  let dismissCalls = 0
  const nativeAccept = () => ({ success: true })
  const nativeFill = () => ({ success: true })
  const wc = {
    _autofillState: () => ({ visible: true, anchor, suggestions: [address] }),
    _autofillAccept: nativeAccept,
    _passwordsFillBestMatch: nativeFill,
    _autofillDismiss: () => { dismissCalls++; return { success: true } },
  }
  const { autofill } = facades(wc)
  assert.deepEqual(await autofill.trigger(), { shown: true })
  assert.deepEqual(autofill.dismiss(), { success: true })
  assert.equal(dismissCalls, 1)
  assert.equal(wc._autofillAccept, nativeAccept)
  assert.equal(wc._passwordsFillBestMatch, nativeFill)
  assert.deepEqual(facades({}).autofill.dismiss(), { success: true })
})

test('capabilities omit blocked semantic actions and preserve unrelated automation', () => {
  assert.deepEqual(BROWSER_RUN_TAB_CAPABILITIES.autofill, ['state', 'trigger', 'dismiss'])
  assert.ok(BROWSER_RUN_TAB_CAPABILITIES.nativeInput.includes('click'))
  assert.ok(BROWSER_RUN_TAB_CAPABILITIES.nativeInput.includes('keypress'))
  assert.ok(BROWSER_RUN_TAB_CAPABILITIES.locatorActions.includes('fill'))
  assert.ok(BROWSER_RUN_TAB_CAPABILITIES.navigation.includes('goto'))
  assert.ok(BROWSER_RUN_TAB_CAPABILITIES.guardrails.some((text) => text.includes('credential_api_unavailable')))
})
