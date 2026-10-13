import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserShellTerminalSnapshot } from '../../src/shared/terminal/contracts.ts'
import { createTerminalDisplayTracker, deriveTerminalTabDisplayState, EMPTY_TERMINAL_TAB_DISPLAY } from '../../src/renderer/features/terminal/terminal-display-tracker.ts'
import { setTerminalTabDisplayState, terminalTabDisplayStore } from '../../src/renderer/features/terminal/terminal-tab-display-store.ts'

function snapshot(cwd: string): BrowserShellTerminalSnapshot {
  return { id: 'pty', terminalInstanceId: 'one', conversationId: 'chat', scopeId: 'scope',
    projectPath: '/tmp/project', cwd, shell: '/bin/zsh', state: 'running', commandRunning: false,
    createdAt: 1, updatedAt: 2, cols: 80, rows: 24 }
}

test('cwd-only changes publish even when the terminal has no OSC title or CLI app', () => {
  const tracker = createTerminalDisplayTracker()
  assert.equal(tracker.update('one', snapshot('/tmp/project')), true)
  assert.deepEqual(tracker.displayFor('one', true), {
    title: null, cliAppId: null, cwd: '/tmp/project', sessionProjectPath: '/tmp/project',
  })
  assert.equal(tracker.shouldPublish(tracker.displayFor('one', true)), true)
  assert.equal(tracker.update('one', snapshot('/tmp/project')), false)
  assert.equal(tracker.shouldPublish(tracker.displayFor('one', true)), false)
  assert.equal(tracker.update('one', snapshot('/tmp/project/src')), true)
  assert.equal(tracker.shouldPublish(tracker.displayFor('one', true)), true)
  assert.equal(tracker.displayFor('one', true).cwd, '/tmp/project/src')
  tracker.update('two', snapshot('/tmp/project/tests'))
  assert.equal(tracker.displayFor('two', true).cwd, '/tmp/project/tests')
  assert.equal(tracker.displayFor('one', true).cwd, '/tmp/project/src')
  assert.equal(tracker.displayFor('two', false), EMPTY_TERMINAL_TAB_DISPLAY)
  tracker.remove('one')
  assert.equal(tracker.displayFor('one', true), EMPTY_TERMINAL_TAB_DISPLAY)
  assert.deepEqual(deriveTerminalTabDisplayState(null), EMPTY_TERMINAL_TAB_DISPLAY)
})

test('host display store retains idle directory state, dedupes changes, and clears it on release', () => {
  const tabId = 900001
  let changes = 0
  const unsubscribe = terminalTabDisplayStore.subscribe(() => { changes += 1 })
  try {
    const initial = deriveTerminalTabDisplayState(snapshot('/tmp/project'))
    setTerminalTabDisplayState(tabId, initial)
    assert.deepEqual(terminalTabDisplayStore.getSnapshot().get(tabId), initial)
    setTerminalTabDisplayState(tabId, { ...initial })
    assert.equal(changes, 1)
    setTerminalTabDisplayState(tabId, { ...initial, cwd: '/tmp/project/src' })
    assert.equal(changes, 2)
    assert.equal(terminalTabDisplayStore.getSnapshot().get(tabId)?.cwd, '/tmp/project/src')
    setTerminalTabDisplayState(tabId, EMPTY_TERMINAL_TAB_DISPLAY)
    assert.equal(terminalTabDisplayStore.getSnapshot().has(tabId), false)
    assert.equal(changes, 3)
  } finally {
    unsubscribe()
    setTerminalTabDisplayState(tabId, EMPTY_TERMINAL_TAB_DISPLAY)
  }
})
