import test from 'node:test'
import assert from 'node:assert/strict'

import type { ProjectGitChangedEvent } from '../../src/shared/project-git/contracts'
import {
  acquireProjectGitDiffPrewarm,
  getActivePrewarmProjectPaths,
  type ProjectGitPrewarmApi,
} from '../../src/renderer/features/project-git/components/use-project-git-diff-prewarm'

function makeFakeApi() {
  const calls = {
    watchChanges: [] as string[],
    unwatchChanges: [] as string[],
    enumerate: [] as string[],
  }
  let changedListener: ((event: ProjectGitChangedEvent) => void) | null = null
  let nextWatchId = 0

  const api: ProjectGitPrewarmApi = {
    watchChanges: async ({ projectPath }) => {
      calls.watchChanges.push(projectPath)
      nextWatchId += 1
      return { success: true, watchId: `watch-${nextWatchId}` }
    },
    unwatchChanges: ({ watchId }) => {
      calls.unwatchChanges.push(watchId)
    },
    onChanged: (callback) => {
      changedListener = callback
      return () => {
        changedListener = null
      }
    },
    enumerate: (projectPath) => {
      calls.enumerate.push(projectPath)
    },
  }

  return {
    api,
    calls,
    emitChanged: (event: Partial<ProjectGitChangedEvent>) => {
      changedListener?.({
        watchId: 'watch-1',
        projectPath: '/project',
        gitRoot: '/project',
        changeVersion: 1,
        source: 'watcher',
        reason: 'test',
        ...event,
      } as ProjectGitChangedEvent)
    },
    hasChangedListener: () => changedListener !== null,
  }
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const waitForDebounce = () => new Promise<void>((resolve) => setTimeout(resolve, 300))

test('prewarm enumerates only after the watch is registered', async () => {
  const { api, calls } = makeFakeApi()
  const release = acquireProjectGitDiffPrewarm('/project', api)
  try {
    // Synchronously nothing yet: the enumerate cache needs the active watch.
    assert.deepEqual(calls.enumerate, [])
    await flushMicrotasks()
    assert.deepEqual(calls.watchChanges, ['/project'])
    assert.deepEqual(calls.enumerate, ['/project'])
  } finally {
    release()
  }
  assert.deepEqual(calls.unwatchChanges, ['watch-1'])
  assert.deepEqual(getActivePrewarmProjectPaths(), [])
})

test('prewarms are shared per project and stop on last release', async () => {
  const { api, calls, hasChangedListener } = makeFakeApi()
  const releaseFirst = acquireProjectGitDiffPrewarm('/project', api)
  const releaseSecond = acquireProjectGitDiffPrewarm('/project', api)
  await flushMicrotasks()

  assert.deepEqual(calls.watchChanges, ['/project'], 'one watch for two holders')
  assert.deepEqual(getActivePrewarmProjectPaths(), ['/project'])

  releaseFirst()
  releaseFirst() // double release must not decrement twice
  assert.deepEqual(calls.unwatchChanges, [], 'watch survives while a holder remains')

  releaseSecond()
  assert.deepEqual(calls.unwatchChanges, ['watch-1'])
  assert.equal(hasChangedListener(), false)
  assert.deepEqual(getActivePrewarmProjectPaths(), [])
})

test('change events re-enumerate after a debounce, filtered by watch id', async () => {
  const { api, calls, emitChanged } = makeFakeApi()
  const release = acquireProjectGitDiffPrewarm('/project', api)
  try {
    await flushMicrotasks()
    assert.deepEqual(calls.enumerate, ['/project'])

    // Another watcher's event must be ignored.
    emitChanged({ watchId: 'someone-else' })
    await waitForDebounce()
    assert.deepEqual(calls.enumerate, ['/project'])

    // A burst of own events coalesces into one re-enumerate.
    emitChanged({})
    emitChanged({})
    emitChanged({})
    assert.deepEqual(calls.enumerate, ['/project'], 'debounced, not immediate')
    await waitForDebounce()
    assert.deepEqual(calls.enumerate, ['/project', '/project'])
  } finally {
    release()
  }
})

test('release before the watch resolves still unwatches', async () => {
  const { api, calls } = makeFakeApi()
  const release = acquireProjectGitDiffPrewarm('/project', api)
  release()
  await flushMicrotasks()
  assert.deepEqual(calls.unwatchChanges, ['watch-1'])
  assert.deepEqual(calls.enumerate, [], 'no enumerate after disposal')
})
