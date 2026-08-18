import assert from 'node:assert/strict'
import test from 'node:test'

import {
  focusTerminalContentView,
  focusTerminalContentViewWhenReady,
} from '../../src/renderer/features/tabs/lib/terminal-contentview-focus.ts'

const terminalUrl = 'radius://terminal/?scopeId=s&conversationId=c&terminalInstanceId=t'

test('terminal contentview focus uses native focus and one terminal page message', () => {
  const calls: string[] = []
  const target = {
    focus: () => {
      calls.push('focus')
    },
    focusGuest: () => {
      calls.push('focusGuest')
      return true
    },
    getBoundWebContentsId: () => 7,
    sendToInternalPage: (channel: string) => {
      calls.push(channel)
    },
  }

  assert.equal(focusTerminalContentView(target, terminalUrl, { expectedWebContentsId: 7 }), true)
  assert.deepEqual(calls, ['focus', 'focusGuest', 'terminal:focus'])
})

test('terminal contentview focus ignores stale or non-terminal targets', () => {
  const calls: string[] = []
  const target = {
    focus: () => {
      calls.push('focus')
    },
    getBoundWebContentsId: () => 7,
    sendToInternalPage: (channel: string) => {
      calls.push(channel)
    },
  }

  assert.equal(focusTerminalContentView(target, terminalUrl, { expectedWebContentsId: 8 }), false)
  assert.equal(focusTerminalContentView(target, 'radius://chat/', { expectedWebContentsId: 7 }), false)
  assert.deepEqual(calls, [])
})

test('terminal contentview focus waits for native readiness and skips stale requests', async () => {
  const calls: string[] = []
  let readyResolved = false
  const target = {
    focus: () => {
      calls.push('focus')
    },
    getBoundWebContentsId: () => 7,
    sendToInternalPage: (channel: string) => {
      calls.push(channel)
    },
    whenReady: async () => {
      calls.push('whenReady')
      readyResolved = true
    },
  }

  assert.equal(await focusTerminalContentViewWhenReady(target, terminalUrl, {
    expectedWebContentsId: 7,
    isCurrent: () => readyResolved,
  }), true)
  assert.deepEqual(calls, ['whenReady', 'focus', 'terminal:focus'])

  calls.length = 0
  assert.equal(await focusTerminalContentViewWhenReady(target, terminalUrl, {
    expectedWebContentsId: 7,
    isCurrent: () => false,
  }), false)
  assert.deepEqual(calls, ['whenReady'])
})
