import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { browserPromptsSuppressed, onBrowserPromptsSuppressed, suppressBrowserPrompts } from '../../src/main/features/browser-surfaces/browser-prompt-suppression'

const host = () => new EventEmitter() as BrowserWindow

test('suppression is physical-host scoped, releases are idempotent and cannot uncover another NUX', () => {
  const a = host(), b = host()
  let dismissals = 0
  const unsubscribe = onBrowserPromptsSuppressed(a, () => { dismissals++ })
  const releaseFirst = suppressBrowserPrompts(a)
  const releaseReplay = suppressBrowserPrompts(a)
  assert.equal(browserPromptsSuppressed(a), true)
  assert.equal(browserPromptsSuppressed(b), false)
  assert.equal(dismissals, 1)
  releaseFirst()
  releaseFirst()
  assert.equal(browserPromptsSuppressed(a), true)
  releaseReplay()
  assert.equal(browserPromptsSuppressed(a), false)
  assert.equal(a.listenerCount('closed'), 0)
  unsubscribe()
  suppressBrowserPrompts(a)()
  assert.equal(dismissals, 1)
})

test('host destruction releases all leases even if native close callbacks never arrive', () => {
  const window = host()
  const release = suppressBrowserPrompts(window)
  suppressBrowserPrompts(window)
  window.emit('closed')
  assert.equal(browserPromptsSuppressed(window), false)
  release()
  assert.equal(browserPromptsSuppressed(window), false)
  assert.equal(window.listenerCount('closed'), 0)
})
