import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { focusClaimedPageControls, NativeAgentControlFocusController } from '../../src/main/features/native-shell/agent-control-focus'

test('only the focused claimed holder transfers keyboard input into native controls', () => {
  const state = { browserContentHidden: false, contentFullscreen: false,
    tabs: [{ tabId: 11, title: 'Page', url: 'https://example.test', active: true,
      pinned: false, loading: false, favicons: [], agentControlId: 'run' }] }
  let focused = true
  let destroyed = false
  const page = Object.assign(new EventEmitter(), { isFocused: () => focused, isDestroyed: () => destroyed })
  const calls: number[] = []
  const focus = (id: number) => { calls.push(id); return true }
  // A browser id that happens to equal another tab's holder must not match.
  const tabs = [{ id: 11, webContentsHandleId: 12, webContents: page },
    { id: 12, webContentsHandleId: 11, webContents: page }]
  assert.equal(focusClaimedPageControls(state, () => tabs, focus), true)
  assert.deepEqual(calls, [11])
  calls.length = 0
  focused = false
  assert.equal(focusClaimedPageControls(state, () => tabs, focus), false, 'chat/omnibox focus is preserved')
  focused = true
  destroyed = true
  assert.equal(focusClaimedPageControls(state, () => tabs, focus), false)
  destroyed = false
  assert.equal(focusClaimedPageControls({ ...state, browserContentHidden: true }, () => tabs, focus), false)
  assert.equal(focusClaimedPageControls({ ...state, contentFullscreen: true }, () => tabs, focus), false)
  assert.equal(focusClaimedPageControls({ ...state, tabs: [] }, () => tabs, focus), false)
  assert.equal(focusClaimedPageControls(state, () => tabs, () => false), false, 'hidden native panes refuse focus')
  assert.deepEqual(calls, [])
})

test('refocus is covered until release and stale page listeners cannot take focus', () => {
  const state = { browserContentHidden: false, contentFullscreen: false,
    tabs: [{ tabId: 11, title: 'Page', url: 'https://example.test', active: true,
      pinned: false, loading: false, favicons: [], agentControlId: 'run' }] }
  const page = Object.assign(new EventEmitter(), { isFocused: () => true, isDestroyed: () => false })
  const replacement = Object.assign(new EventEmitter(), { isFocused: () => false, isDestroyed: () => false })
  let tabs = [{ webContentsHandleId: 11, webContents: page }]
  let calls = 0
  const controller = new NativeAgentControlFocusController(() => tabs, () => { calls++; return true })
  controller.update(state)
  assert.equal(calls, 1)
  page.emit('focus')
  assert.equal(calls, 2)
  const stale = page.listeners('focus')[0]
  tabs = [{ webContentsHandleId: 11, webContents: replacement }]
  controller.update(state)
  stale()
  assert.equal(calls, 2)
  assert.equal(page.listenerCount('focus'), 0)
  controller.update({ ...state, tabs: [] })
  assert.equal(replacement.listenerCount('focus'), 0)
  controller.update(state)
  controller.release()
  assert.equal(replacement.listenerCount('focus'), 0)
  assert.equal(replacement.listenerCount('destroyed'), 0)
})
