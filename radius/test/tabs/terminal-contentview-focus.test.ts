import assert from 'node:assert/strict'
import test from 'node:test'

import {
  focusTerminalContentView,
  focusTerminalContentViewWhenReady,
} from '../../src/renderer/features/tabs/lib/terminal-contentview-focus.ts'

const terminalUrl = 'radius://terminal/?scopeId=s&conversationId=c&terminalInstanceId=t'

test('an unbound native terminal cannot consume focus by merely posting a message', () => {
  const calls: string[] = []
  let bound = false
  const target = {
    focusContentViewGuest: () => { calls.push('native'); return bound },
    focus: () => { calls.push('dom') },
    sendToInternalPage: (channel: string) => { calls.push(channel) },
  }
  assert.equal(focusTerminalContentView(target, terminalUrl), false)
  assert.deepEqual(calls, ['native'])
  bound = true
  assert.equal(focusTerminalContentView(target, terminalUrl), true)
  assert.deepEqual(calls, ['native', 'native', 'terminal:focus'])
})

test('message-only and failed native targets cannot pretend to own terminal input', () => {
  let messages = 0
  const sendToInternalPage = () => { messages += 1 }
  assert.equal(focusTerminalContentView({ sendToInternalPage }, terminalUrl), false)
  assert.equal(focusTerminalContentView({
    focusContentViewGuest: () => { throw new Error('detached') },
    focus: () => {},
    sendToInternalPage,
  }, terminalUrl), false)
  assert.equal(focusTerminalContentView({
    focus: () => {},
    focusGuest: () => false,
    sendToInternalPage,
  }, terminalUrl), false)
  assert.equal(messages, 0)
})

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

test('terminal contentview focus prefers holder-backed WebContents focus over DOM focus', () => {
  const calls: string[] = []
  const target = {
    focusContentViewGuest: () => {
      calls.push('focusContentViewGuest')
      return true
    },
    focus: () => {
      calls.push('focus')
    },
    focusGuest: () => {
      calls.push('focusGuest')
      return true
    },
    sendToInternalPage: (channel: string) => {
      calls.push(channel)
    },
  }

  assert.equal(focusTerminalContentView(target, terminalUrl), true)
  assert.deepEqual(calls, ['focusContentViewGuest', 'terminal:focus'])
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
