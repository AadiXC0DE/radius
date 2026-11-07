import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cacheProjectGitSurfaceStatus,
  getCachedProjectGitSurfaceStatus,
  subscribeProjectGitSurfaceStatus,
} from '../../src/renderer/features/tabs/internal-pages/project-git-surface-state.ts'

test('Git snapshot subscribers reuse parsed storage and observe cross-window invalidation', () => {
  const originalWindow = globalThis.window
  const target = new EventTarget()
  let reads = 0
  let stored = JSON.stringify({ '/one': { response: { projectPath: '/one', success: false, error: 'old' }, updatedAt: 1 } })
  Object.assign(target, {
    localStorage: {
      getItem: () => { reads++; return stored },
      setItem: (_key: string, value: string) => { stored = value },
    },
  })
  globalThis.window = target as unknown as Window & typeof globalThis
  const values: unknown[] = []
  const unsubscribers = Array.from({ length: 86 }, () => subscribeProjectGitSurfaceStatus((path) => {
    values.push(getCachedProjectGitSurfaceStatus(path)?.response)
  }))
  try {
    const initial = getCachedProjectGitSurfaceStatus('/one')
    for (let i = 0; i < 86; i++) assert.equal(getCachedProjectGitSurfaceStatus('/one'), initial)
    assert.equal(reads, 1)
    const response = { projectPath: '/one', success: false as const, error: 'new' }
    cacheProjectGitSurfaceStatus(response)
    assert.equal(reads, 2, 'one write refreshes storage; its 86 subscribers reuse that result')
    assert.equal(values.length, 86)
    assert.ok(values.every(value => value === response))

    stored = JSON.stringify({ '/two': { response: { projectPath: '/two', success: false, error: 'external' }, updatedAt: 2 } })
    const changed = new Event('storage')
    Object.defineProperty(changed, 'key', { value: 'browser-shell.project-git.surface-state.v1' })
    target.dispatchEvent(changed)
    assert.equal(getCachedProjectGitSurfaceStatus('/one'), null)
    assert.equal(getCachedProjectGitSurfaceStatus('/two')?.updatedAt, 2)
    assert.equal(reads, 3, 'the next read accepts the other window update once')
    stored = JSON.stringify({ ...JSON.parse(stored), '/three': {
      response: { projectPath: '/three', success: false, error: 'queued-event' }, updatedAt: 3,
    } })
    cacheProjectGitSurfaceStatus(response)
    assert.ok(JSON.parse(stored)['/two'], 'a local write preserves externally updated projects')
    assert.ok(JSON.parse(stored)['/three'], 'a local write also preserves updates whose storage event has not arrived')
  } finally {
    for (const unsubscribe of unsubscribers) unsubscribe()
    globalThis.window = originalWindow
  }
})
