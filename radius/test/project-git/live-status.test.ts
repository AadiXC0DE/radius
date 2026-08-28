import test from 'node:test'
import assert from 'node:assert/strict'

import type {
  ProjectGitChangedEvent,
  ProjectGitStatusResponse,
} from '../../src/shared/project-git/contracts'
import {
  acquireProjectGitDiffPrewarm,
  type ProjectGitPrewarmApi,
} from '../../src/renderer/features/project-git/diff/hooks/use-project-git-diff-prewarm'
import {
  isProjectGitHeadChange,
  publishProjectGitLiveStatus,
  subscribeProjectGitLiveStatus,
  type ProjectGitLiveStatusApi,
} from '../../src/renderer/features/project-git/state/project-git-live-status'
import { getActiveProjectGitWatchPaths } from '../../src/renderer/features/project-git/state/project-git-watch-registry'

function projectStatus(branch: string | null): ProjectGitStatusResponse {
  return {
    success: true,
    projectPath: '/project',
    isGitRepository: true,
    currentBranch: branch,
    defaultBranch: 'main',
    dirtyFileCount: 0,
    branches: branch
      ? [{ name: branch, isCurrent: true, uncommittedFileCount: 0 }]
      : [],
  }
}

function makeFakeApi() {
  const calls = {
    enumerate: [] as string[],
    status: [] as string[],
    unwatchChanges: [] as string[],
    watchChanges: [] as string[],
  }
  let changedListener: ((event: ProjectGitChangedEvent) => void) | null = null

  const api: ProjectGitLiveStatusApi & ProjectGitPrewarmApi = {
    status: async ({ projectPath }) => {
      calls.status.push(projectPath)
      return projectStatus('main')
    },
    watchChanges: async ({ projectPath }) => {
      calls.watchChanges.push(projectPath)
      return { success: true, watchId: 'watch-1' }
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
    reenumerateDebounceMs: 40,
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
        reason: 'change',
        ...event,
      })
    },
  }
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

test('HEAD change detection ignores ordinary working-tree and refs events', () => {
  assert.equal(isProjectGitHeadChange({
    watchId: 'watch-1',
    projectPath: '/project',
    gitRoot: '/project',
    changeVersion: 1,
    source: 'watcher',
    reason: 'change',
  }), false)
  assert.equal(isProjectGitHeadChange({
    watchId: 'watch-1',
    projectPath: '/project',
    gitRoot: '/project',
    changeVersion: 2,
    source: 'git-metadata',
    reason: 'change:refs/heads/feature',
  }), false)
  assert.equal(isProjectGitHeadChange({
    watchId: 'watch-1',
    projectPath: '/project',
    gitRoot: '/project',
    changeVersion: 3,
    source: 'watcher',
    reason: 'unlink:HEAD,add:HEAD',
  }), true)
})

test('live branch status and diff prewarm share one project watch', async () => {
  const { api, calls, emitChanged } = makeFakeApi()
  const branches: Array<string | null> = []
  const releaseStatus = subscribeProjectGitLiveStatus('/project', ({ response }) => {
    branches.push(response.currentBranch)
  }, api)
  const releasePrewarm = acquireProjectGitDiffPrewarm('/project', api)

  try {
    await flushMicrotasks()
    assert.deepEqual(calls.watchChanges, ['/project'])
    assert.deepEqual(calls.status, ['/project'])
    assert.deepEqual(calls.enumerate, ['/project'])
    assert.deepEqual(getActiveProjectGitWatchPaths(), ['/project'])

    emitChanged({ source: 'watcher', reason: 'change', paths: ['tracked.txt'] })
    await flushMicrotasks()
    assert.deepEqual(calls.status, ['/project'], 'ordinary file edits must not refresh branch status')

    emitChanged({
      source: 'watcher',
      reason: 'change:HEAD',
      changeVersion: 2,
      currentBranch: 'feature/live-branch',
    })
    await flushMicrotasks()
    assert.deepEqual(calls.status, ['/project'], 'HEAD events patch the cached status without another git query')
    assert.equal(branches.at(-1), 'feature/live-branch')
  } finally {
    releasePrewarm()
    releaseStatus()
  }

  assert.deepEqual(calls.unwatchChanges, ['watch-1'])
  assert.deepEqual(getActiveProjectGitWatchPaths(), [])
})

test('an operation result supersedes an older in-flight status refresh', async () => {
  let resolveStatus: ((response: ProjectGitStatusResponse) => void) | null = null
  const api: ProjectGitLiveStatusApi = {
    status: () => new Promise((resolve) => {
      resolveStatus = resolve
    }),
    watchChanges: async () => ({ success: true, watchId: 'watch-1' }),
    unwatchChanges: () => {},
    onChanged: () => () => {},
  }
  const branches: Array<string | null> = []
  const release = subscribeProjectGitLiveStatus('/project', ({ response }) => {
    branches.push(response.currentBranch)
  }, api)

  try {
    await flushMicrotasks()
    publishProjectGitLiveStatus(projectStatus('feature/new'))
    resolveStatus?.(projectStatus('main'))
    await flushMicrotasks()
    assert.deepEqual(branches, ['feature/new'])
  } finally {
    release()
  }
})
