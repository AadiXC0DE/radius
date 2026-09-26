import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import git from 'isomorphic-git'

import {
  enumerateBranchDiff,
  _getBranchDiffEnumerateCacheSizeForTests,
} from '../../src/main/lib/project-git/branch-diff.ts'
import {
  closeProjectGitChangeWatches,
  notifyProjectGitChanged,
  onProjectGitChanged,
  unwatchProjectGitChanges,
  watchProjectGitChanges,
  _getProjectGitChangeServiceSnapshotForTests,
  _resetProjectGitChangeServiceForTests,
  _setProjectGitChangeWatcherFactoriesForTests,
} from '../../src/main/lib/project-git/project-git-change-service.ts'
import type { ProjectGitChangedEvent } from '../../src/shared/project-git/contracts.ts'

const AUTHOR = { name: 'Radius Test', email: 'radius-test@example.com' } as const

function makeTempRepo(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `radius-git-change-${prefix}-`))
}

async function initRepo(dir: string): Promise<void> {
  await git.init({ fs, dir, defaultBranch: 'main' })
  await git.setConfig({ fs, dir, path: 'user.name', value: AUTHOR.name })
  await git.setConfig({ fs, dir, path: 'user.email', value: AUTHOR.email })
  await git.setConfig({ fs, dir, path: 'commit.gpgsign', value: false })
}

async function writeAndCommit(dir: string, files: Record<string, string>, message: string): Promise<string> {
  for (const [path, contents] of Object.entries(files)) {
    const target = join(dir, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, contents)
    await git.add({ fs, dir, filepath: path })
  }
  return git.commit({ fs, dir, message, author: AUTHOR })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function waitForChange(
  predicate: (event: ProjectGitChangedEvent) => boolean,
  timeoutMs = 2500,
): Promise<ProjectGitChangedEvent> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      unsubscribe()
      reject(new Error('Timed out waiting for project git change event.'))
    }, timeoutMs)
    const unsubscribe = onProjectGitChanged((event) => {
      if (!predicate(event)) return
      clearTimeout(timeout)
      unsubscribe()
      resolve(event)
    })
  })
}

async function expectNoChangeDuring(action: () => void | Promise<void>, ms = 450): Promise<void> {
  let count = 0
  const unsubscribe = onProjectGitChanged(() => {
    count += 1
  })
  try {
    await action()
    await delay(ms)
  } finally {
    unsubscribe()
  }
  assert.equal(count, 0)
}

function createNoopProjectWatcher(onClose?: () => void): unknown {
  const watcher = {
    on() {
      return watcher
    },
    close() {
      onClose?.()
    },
  }
  return watcher
}

function createReadyGitWatcher(onClose?: () => void): unknown {
  type Listener = (...args: unknown[]) => void
  const listeners = new Map<string, Set<Listener>>()

  const watcher = {
    on(eventName: string, listener: Listener) {
      let eventListeners = listeners.get(eventName)
      if (!eventListeners) {
        eventListeners = new Set()
        listeners.set(eventName, eventListeners)
      }
      eventListeners.add(listener)
      return watcher
    },
    once(eventName: string, listener: Listener) {
      const onceListener: Listener = (...args) => {
        watcher.off(eventName, onceListener)
        listener(...args)
      }
      watcher.on(eventName, onceListener)
      if (eventName === 'ready') {
        queueMicrotask(() => {
          for (const readyListener of [...(listeners.get('ready') ?? [])]) readyListener()
        })
      }
      return watcher
    },
    off(eventName: string, listener: Listener) {
      listeners.get(eventName)?.delete(listener)
      return watcher
    },
    close() {
      onClose?.()
      return Promise.resolve()
    },
  }

  return watcher
}

test('project git change service coalesces watcher events into one version bump', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('coalesce')
  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, true)
    if (!watch.success) return

    let eventCount = 0
    const unsubscribe = onProjectGitChanged((event) => {
      if (event.watchId === watch.watchId) eventCount += 1
    })
    const eventPromise = waitForChange((event) => event.watchId === watch.watchId)

    writeFileSync(join(dir, 'a.txt'), 'a\n')
    writeFileSync(join(dir, 'b.txt'), 'b\n')

    const event = await eventPromise
    await delay(350)
    unsubscribe()

    assert.equal(event.source, 'watcher')
    assert.equal(event.changeVersion, 1)
    assert.deepEqual(event.paths?.sort(), ['a.txt', 'b.txt'])
    assert.equal(eventCount, 1)

    await unwatchProjectGitChanges(watch.watchId)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service does not watch or bump for git-ignored subtrees', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('ignored-subtree')
  try {
    await initRepo(dir)
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')
    await writeAndCommit(dir, {
      '.gitignore': 'node_modules/\n',
      'tracked.txt': 'base\n',
    }, 'init')

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, true)
    if (!watch.success) return

    let eventCount = 0
    const unsubscribe = onProjectGitChanged((event) => {
      if (event.watchId === watch.watchId) eventCount += 1
    })

    // Churn inside the ignored subtree must not bump the version: ignored
    // paths cannot affect the diff, and pruning them is what keeps watcher
    // startup fast on real repos.
    writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 2\n')
    writeFileSync(join(dir, 'node_modules', 'pkg', 'extra.js'), 'module.exports = 3\n')
    await delay(1300)
    assert.equal(eventCount, 0, 'ignored-subtree churn must not produce change events')

    // A tracked change still bumps.
    const eventPromise = waitForChange((event) => event.watchId === watch.watchId)
    writeFileSync(join(dir, 'tracked.txt'), 'changed\n')
    const event = await eventPromise
    assert.equal(event.source, 'watcher')
    unsubscribe()

    await unwatchProjectGitChanges(watch.watchId)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service uses one native recursive project watcher', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('watch-strategy')
  const projectWatchCalls: Array<{ projectPath: string; options: unknown }> = []
  const gitWatchCalls: Array<{
    targets: string[]
    options: { ignoreInitial?: boolean; ignored?: (candidatePath: string) => boolean }
  }> = []
  let projectCloseCount = 0
  let gitCloseCount = 0

  _setProjectGitChangeWatcherFactoriesForTests({
    createProjectWatcher: (projectPath, options) => {
      projectWatchCalls.push({ projectPath, options })
      return createNoopProjectWatcher(() => {
        projectCloseCount += 1
      }) as never
    },
    createGitMetadataWatcher: (targets, options) => {
      gitWatchCalls.push({ targets, options })
      return createReadyGitWatcher(() => {
        gitCloseCount += 1
      }) as never
    },
  })

  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, true)
    if (!watch.success) return

    assert.deepEqual(projectWatchCalls, [{ projectPath: dir, options: { recursive: true } }])
    assert.equal(gitWatchCalls.length, 1)
    assert.deepEqual(gitWatchCalls[0].targets, [
      join(dir, '.git', 'HEAD'),
      join(dir, '.git', 'index'),
      join(dir, '.git', 'refs'),
      join(dir, '.git', 'packed-refs'),
    ])
    assert.equal(gitWatchCalls[0].options.ignoreInitial, true)
    assert.equal(gitWatchCalls[0].options.ignored?.(join(dir, '.git', 'objects', 'aa')), true)
    assert.equal(gitWatchCalls[0].options.ignored?.(join(dir, '.git', 'refs', 'heads', 'main')), false)

    await unwatchProjectGitChanges(watch.watchId)
    assert.equal(projectCloseCount, 1)
    assert.equal(gitCloseCount, 1)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service closes every watch id for one workspace path', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('close-project')
  let projectCloseCount = 0
  let gitCloseCount = 0
  _setProjectGitChangeWatcherFactoriesForTests({
    createProjectWatcher: () => createNoopProjectWatcher(() => {
      projectCloseCount += 1
    }) as never,
    createGitMetadataWatcher: () => createReadyGitWatcher(() => {
      gitCloseCount += 1
    }) as never,
  })

  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')
    const first = await watchProjectGitChanges(dir)
    const second = await watchProjectGitChanges(dir)
    assert.equal(first.success, true)
    assert.equal(second.success, true)

    assert.equal(await closeProjectGitChangeWatches(dir), 1)
    assert.equal(projectCloseCount, 1)
    assert.equal(gitCloseCount, 1)
    assert.deepEqual(_getProjectGitChangeServiceSnapshotForTests().activeProjects, [])
    if (first.success) assert.equal((await unwatchProjectGitChanges(first.watchId)).success, false)
    if (second.success) assert.equal((await unwatchProjectGitChanges(second.watchId)).success, false)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service returns failure when native watcher creation fails', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('watch-failure')
  let triedGitWatcher = false

  _setProjectGitChangeWatcherFactoriesForTests({
    createProjectWatcher: () => {
      throw Object.assign(new Error('EMFILE: too many open files, watch'), { code: 'EMFILE' })
    },
    createGitMetadataWatcher: () => {
      triedGitWatcher = true
      return createReadyGitWatcher() as never
    },
  })

  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, false)
    if (watch.success) return

    assert.equal(watch.watchId, null)
    assert.match(watch.error, /EMFILE/)
    assert.equal(triedGitWatcher, false)
    assert.deepEqual(_getProjectGitChangeServiceSnapshotForTests().activeProjects, [])
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service watches attached project folders without leaking repo-root paths', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('attached')
  const project = join(dir, 'attached')
  try {
    await initRepo(dir)
    await writeAndCommit(dir, {
      'attached/app.txt': 'base\n',
      'outside.txt': 'base\n',
    }, 'init')

    const watch = await watchProjectGitChanges(project)
    assert.equal(watch.success, true)
    if (!watch.success) return
    await delay(350)

    await expectNoChangeDuring(() => {
      writeFileSync(join(dir, 'outside.txt'), 'outside changed\n')
    })

    const eventPromise = waitForChange((event) => event.watchId === watch.watchId)
    writeFileSync(join(project, 'app.txt'), 'project changed\n')
    const event = await eventPromise

    assert.equal(event.projectPath, project)
    assert.equal(event.gitRoot, dir)
    assert.deepEqual(event.paths, ['app.txt'])

    await unwatchProjectGitChanges(watch.watchId)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service invalidates on git metadata but ignores git objects noise', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('metadata')
  try {
    await initRepo(dir)
    const commitOid = await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, true)
    if (!watch.success) return
    await delay(350)

    const eventPromise = waitForChange((event) => event.watchId === watch.watchId)
    writeFileSync(join(dir, '.git', 'refs', 'heads', 'metadata-test'), `${commitOid}\n`)
    const event = await eventPromise

    assert.equal(event.source, 'git-metadata')
    assert.match(event.reason, /refs\/heads\/metadata-test/)
    assert.equal(event.paths, undefined)

    await expectNoChangeDuring(() => {
      const objectDir = join(dir, '.git', 'objects', 'aa')
      mkdirSync(objectDir, { recursive: true })
      writeFileSync(join(objectDir, 'noise'), 'noise')
    })

    await unwatchProjectGitChanges(watch.watchId)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service includes the checked-out branch when HEAD changes', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('head-branch')
  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')
    await git.branch({ fs, dir, ref: 'feature/live-branch' })

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, true)
    if (!watch.success) return
    await delay(350)

    const eventPromise = waitForChange((event) => (
      event.watchId === watch.watchId && event.reason.includes('HEAD')
    ))
    await git.checkout({ fs, dir, ref: 'feature/live-branch' })
    const event = await eventPromise

    assert.equal(event.currentBranch, 'feature/live-branch')

    await unwatchProjectGitChanges(watch.watchId)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('project git change service reference-counts project watchers', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('refs')
  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')

    const first = await watchProjectGitChanges(dir)
    const second = await watchProjectGitChanges(dir)
    assert.equal(first.success, true)
    assert.equal(second.success, true)
    if (!first.success || !second.success) return

    let snapshot = _getProjectGitChangeServiceSnapshotForTests()
    assert.equal(snapshot.activeProjects.length, 1)
    assert.equal(snapshot.activeProjects[0].watchCount, 2)
    assert.equal(snapshot.watchCount, 2)

    await unwatchProjectGitChanges(first.watchId)
    snapshot = _getProjectGitChangeServiceSnapshotForTests()
    assert.equal(snapshot.activeProjects.length, 1)
    assert.equal(snapshot.activeProjects[0].watchCount, 1)
    assert.equal(snapshot.watchCount, 1)

    await unwatchProjectGitChanges(second.watchId)
    snapshot = _getProjectGitChangeServiceSnapshotForTests()
    assert.equal(snapshot.activeProjects.length, 0)
    assert.equal(snapshot.watchCount, 0)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('branch diff enumerate cache is reused until project changeVersion changes', async () => {
  await _resetProjectGitChangeServiceForTests()
  const dir = makeTempRepo('cache')
  try {
    await initRepo(dir)
    await writeAndCommit(dir, { 'tracked.txt': 'base\n' }, 'init')
    writeFileSync(join(dir, 'tracked.txt'), 'changed\n')

    const watch = await watchProjectGitChanges(dir)
    assert.equal(watch.success, true)
    if (!watch.success) return
    await delay(350)

    const first = await enumerateBranchDiff(dir)
    const second = await enumerateBranchDiff(dir)
    assert.equal(first.success, true)
    assert.equal(second.success, true)
    if (!first.success || !second.success) return
    assert.equal(first.changeVersion, second.changeVersion)
    assert.equal(_getBranchDiffEnumerateCacheSizeForTests(), 1)

    const eventPromise = waitForChange((event) => event.watchId === watch.watchId)
    notifyProjectGitChanged({ projectPath: dir, source: 'agent', paths: ['tracked.txt'] })
    const event = await eventPromise
    assert.equal(event.source, 'agent')
    assert.equal(_getBranchDiffEnumerateCacheSizeForTests(), 0)

    const third = await enumerateBranchDiff(dir)
    assert.equal(third.success, true)
    if (!third.success) return
    assert.equal(third.changeVersion, event.changeVersion)
    assert.equal(_getBranchDiffEnumerateCacheSizeForTests(), 1)

    await unwatchProjectGitChanges(watch.watchId)
  } finally {
    await _resetProjectGitChangeServiceForTests()
    rmSync(dir, { recursive: true, force: true })
  }
})
