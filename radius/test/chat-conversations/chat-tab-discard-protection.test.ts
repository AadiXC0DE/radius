import assert from 'node:assert/strict'
import test from 'node:test'

import {
  chatTabRequiresDiscardProtection,
  tabDiscardProtectionReason,
} from '../../src/renderer/features/tabs/lib/chat-tab-discard-protection.ts'

test('chat discard protection is limited to streaming and unread favicon states', () => {
  assert.equal(chatTabRequiresDiscardProtection('streaming', false), true)
  assert.equal(chatTabRequiresDiscardProtection('streaming', true), true)
  assert.equal(chatTabRequiresDiscardProtection('done', false), true)
  assert.equal(chatTabRequiresDiscardProtection('done', true), false)
  assert.equal(chatTabRequiresDiscardProtection(null, false), false)
  assert.equal(chatTabRequiresDiscardProtection(undefined, false), false)
})

const ordinaryTab = {
  active: false,
  chatFaviconStatus: null,
  pinned: false,
  terminalCommandRunning: false,
} as const

test('product protection leases cover pinned tabs and live terminals', () => {
  assert.equal(tabDiscardProtectionReason({ ...ordinaryTab, pinned: true }), 'pinned-tab')
  assert.equal(
    tabDiscardProtectionReason({ ...ordinaryTab, terminalCommandRunning: true }),
    'terminal-running',
  )
})

test('pinned-group placement alone does not keep every member renderer alive', () => {
  assert.equal(tabDiscardProtectionReason(ordinaryTab), null)
})

test('idle internal surfaces defer to Chromium eligibility', () => {
  assert.equal(tabDiscardProtectionReason(ordinaryTab), null)
  assert.equal(
    tabDiscardProtectionReason({ ...ordinaryTab, chatFaviconStatus: 'done', active: true }),
    null,
  )
})

test('chat streaming and unread states retain protection', () => {
  assert.equal(
    tabDiscardProtectionReason({ ...ordinaryTab, chatFaviconStatus: 'streaming' }),
    'chat-streaming',
  )
  assert.equal(
    tabDiscardProtectionReason({ ...ordinaryTab, chatFaviconStatus: 'done' }),
    'chat-unread',
  )
})
