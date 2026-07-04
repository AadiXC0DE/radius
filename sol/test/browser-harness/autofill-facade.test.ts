import test from 'node:test'
import assert from 'node:assert/strict'
import type { WebContents } from 'electron'

import { createAutofillFacades } from '../../src/main/features/browser-harness/user-runtime/facades/autofill.ts'
import { BROWSER_RUN_TAB_CAPABILITIES } from '../../src/main/features/browser-harness/user-runtime/capabilities.ts'

test('autofill facade normalizes browser-owned popup state without generated password plaintext', () => {
  const wc = {
    _autofillState: () => ({
      visible: true,
      anchor: { x: 12, y: 34, width: 180, height: 22 },
      suggestions: [
        {
          id: 'opaque-password',
          index: 0,
          kind: 'password',
          label: 'quentin@example.test',
          sublabel: 'example.test',
        },
        {
          id: 'opaque-generated',
          index: 1,
          kind: 'generated-password',
          label: 'should-not-leak',
          sublabel: 'also-hidden',
        },
        {
          id: 'otp',
          index: 2,
          kind: 'otp',
          label: '123456',
        },
      ],
    }),
  } as unknown as WebContents

  const { autofill } = createAutofillFacades({ wc })
  const state = (autofill.state as () => {
    visible: boolean
    anchor: { x: number; y: number; width: number; height: number } | null
    suggestions: Array<{ id: string; kind: string; label: string | null; sublabel: string | null }>
  })()

  assert.equal(state.visible, true)
  assert.deepEqual(state.anchor, { x: 12, y: 34, width: 180, height: 22 })
  assert.equal(state.suggestions.length, 2)
  assert.equal(state.suggestions[0]?.id, 'opaque-password')
  assert.equal(state.suggestions[0]?.label, 'quentin@example.test')
  assert.equal(state.suggestions[1]?.kind, 'generated-password')
  assert.equal(state.suggestions[1]?.label, null)
  assert.equal(state.suggestions[1]?.sublabel, null)
})

test('autofill.accept passes only opaque selector input and returns coarse filled field kinds', () => {
  let received: unknown
  const wc = {
    _autofillAccept: (input: unknown) => {
      received = input
      return {
        success: true,
        filledFields: ['username', 'password', 'password', 'secret-value'],
      }
    },
  } as unknown as WebContents

  const { autofill } = createAutofillFacades({ wc })
  const result = (autofill.accept as (input: unknown) => unknown)({
    id: 'opaque-password',
    password: 'must-not-forward',
  }) as { success: boolean; filledFields?: string[] }

  assert.deepEqual(received, { id: 'opaque-password' })
  assert.deepEqual(result, { success: true, filledFields: ['username', 'password'] })
})

test('passwords.fillBestMatch forwards submit only and preserves blocked reasons', async () => {
  let received: unknown
  const wc = {
    _passwordsFillBestMatch: (input: unknown) => {
      received = input
      return { success: false, reason: 'ambiguous' }
    },
  } as unknown as WebContents

  const { passwords } = createAutofillFacades({ wc })
  const result = await (passwords.fillBestMatch as (input: unknown) => Promise<unknown>)({
    submit: true,
    username: 'quentin@example.test',
    password: 'must-not-forward',
  }) as { success: boolean; reason?: string }

  assert.deepEqual(received, { submit: true })
  assert.deepEqual(result, { success: false, reason: 'ambiguous' })
})

test('autofill capabilities advertise semantic handoff methods', () => {
  assert.deepEqual(
    BROWSER_RUN_TAB_CAPABILITIES.autofill,
    ['state', 'trigger', 'accept', 'dismiss', 'passwords.fillBestMatch'],
  )
})
