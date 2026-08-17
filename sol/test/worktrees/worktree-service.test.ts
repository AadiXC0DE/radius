import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  _clearNewbornWorktreeProtectionsForTests,
  archiveSolWorktreeForHistory,
  cleanupSolWorktrees,
  createSolWorktree,
  deleteSolWorktree,
  listSolWorktrees,
  renameSolWorktree,
  restoreSolWorktreeFromHistory,
  startDeletingSolWorktree,
} from '../../src/main/features/worktrees/worktree-service.ts'

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Radius Test',
  GIT_AUTHOR_EMAIL: 'sol-test@example.com',
  GIT_COMMITTER_NAME: 'Radius Test',
  GIT_COMMITTER_EMAIL: 'sol-test@example.com',
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: GIT_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function writeRepoFile(repoPath: string, relativePath: string, contents: string): void {
  const target = path.join(repoPath, relativePath)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, contents, 'utf8')
}

function createRepo(prefix: string): string {
  const repoPath = mkdtempSync(path.join(tmpdir(), `sol-worktree-${prefix}-`))
  git(repoPath, ['init'])
  git(repoPath, ['config', 'user.name', 'Radius Test'])
  git(repoPath, ['config', 'user.email', 'sol-test@example.com'])
  git(repoPath, ['config', 'commit.gpgsign', 'false'])
  return repoPath
}

function commitAll(repoPath: string, message: string): string {
  git(repoPath, ['add', '.'])
  git(repoPath, ['commit', '-m', message, '--no-gpg-sign'])
  return git(repoPath, ['rev-parse', 'HEAD']).trim()
}

async function withSolHome<T>(prefix: string, action: (solHome: string) => Promise<T>): Promise<T> {
  const previousHome = process.env.SOL_BROWSER_HOME
  const solHome = mkdtempSync(path.join(tmpdir(), `sol-browser-${prefix}-`))
  process.env.SOL_BROWSER_HOME = solHome
  try {
    return await action(solHome)
  } finally {
    if (previousHome === undefined) {
      delete process.env.SOL_BROWSER_HOME
    } else {
      process.env.SOL_BROWSER_HOME = previousHome
    }
    rmSync(solHome, { recursive: true, force: true })
  }
}

test('worktree paths use generated ids instead of labels', async () => {
  await withSolHome('paths', async (solHome) => {
    const repoPath = createRepo('paths')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const first = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Friendly Feature Label',
        startingState: 'head',
      })
      const second = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Another Feature Label',
        startingState: 'head',
      })

      assert.equal(first.success, true)
      assert.equal(second.success, true)
      if (!first.success || !second.success) return

      const firstPath = first.workspace.worktree?.path ?? ''
      const secondPath = second.workspace.worktree?.path ?? ''
      assert.notEqual(firstPath, secondPath)
      assert.ok(firstPath.startsWith(path.join(solHome, 'worktrees')))
      assert.ok(secondPath.startsWith(path.join(solHome, 'worktrees')))
      assert.equal(path.basename(firstPath), path.basename(repoPath).toLowerCase())
      assert.equal(path.basename(secondPath), path.basename(repoPath).toLowerCase())
      assert.doesNotMatch(firstPath, /friendly-feature-label/i)
      assert.doesNotMatch(secondPath, /another-feature-label/i)
      assert.equal(listSolWorktrees().worktrees.length, 2)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('worktree nicknames must be unique (case-insensitive) across worktrees', async () => {
  await withSolHome('duplicate-label', async () => {
    const repoPath = createRepo('duplicate-label')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const first = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Feature X',
        startingState: 'head',
      })
      assert.equal(first.success, true)

      // Same nickname with different casing/spacing must be rejected.
      const duplicate = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: '  feature   x ',
        startingState: 'head',
      })
      assert.equal(duplicate.success, false)
      if (duplicate.success) return
      assert.equal(duplicate.errorType, 'duplicate-label')
      assert.match(duplicate.error, /already exists/i)
      assert.equal(listSolWorktrees().worktrees.length, 1)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('rename updates a Radius-managed worktree label without moving the worktree path', async () => {
  await withSolHome('rename-label', async () => {
    const repoPath = createRepo('rename-label')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Original Label',
        startingState: 'head',
      })
      assert.equal(response.success, true)
      if (!response.success) return
      const originalPath = response.workspace.rootPath

      const rename = renameSolWorktree({
        workspaceId: response.workspace.id,
        label: '  Better   Label  ',
      })
      assert.equal(rename.success, true)
      if (!rename.success) return

      assert.equal(rename.workspace.label, 'Better Label')
      assert.equal(rename.workspace.rootPath, originalPath)
      assert.equal(rename.workspace.worktree?.path, response.workspace.worktree?.path)
      assert.equal(listSolWorktrees().worktrees[0]?.label, 'Better Label')
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('rename rejects duplicate worktree nicknames', async () => {
  await withSolHome('rename-duplicate-label', async () => {
    const repoPath = createRepo('rename-duplicate-label')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const first = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Feature One',
        startingState: 'head',
      })
      const second = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Feature Two',
        startingState: 'head',
      })
      assert.equal(first.success, true)
      assert.equal(second.success, true)
      if (!first.success || !second.success) return

      const duplicate = renameSolWorktree({
        workspaceId: second.workspace.id,
        label: ' feature   one ',
      })
      assert.equal(duplicate.success, false)
      if (duplicate.success) return
      assert.equal(duplicate.errorType, 'duplicate-label')
      assert.equal(listSolWorktrees().worktrees.find((record) => record.id === second.workspace.id)?.label, 'Feature Two')
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('default creation uses HEAD and does not copy dirty source state', async () => {
  await withSolHome('head-default', async () => {
    const repoPath = createRepo('head-default')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')
      writeRepoFile(repoPath, 'tracked.txt', 'dirty\n')
      writeRepoFile(repoPath, 'new.txt', 'untracked\n')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Head Copy',
      })

      assert.equal(response.success, true)
      if (!response.success) return

      assert.equal(response.workspace.worktree?.startingState, 'head')
      assert.equal(readFileSync(path.join(response.workspace.rootPath, 'tracked.txt'), 'utf8'), 'base\n')
      assert.equal(existsSync(path.join(response.workspace.rootPath, 'new.txt')), false)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('project settings select ignored files, base ref, and setup lifecycle state', async () => {
  await withSolHome('project-settings', async () => {
    const repoPath = createRepo('project-settings')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      writeRepoFile(repoPath, '.gitignore', '.env.local\n.sol/settings.local.toml\n')
      writeRepoFile(repoPath, '.sol/settings.toml', [
        'version = 1',
        '',
        '[files]',
        'include = [".env.local"]',
        '',
        '[git]',
        'base_ref = "HEAD"',
        'remote = "origin"',
        'push_auto_setup_remote = true',
        '',
        '[scripts]',
        'setup = "pnpm install"',
        '',
      ].join('\n'))
      commitAll(repoPath, 'initial commit')
      writeRepoFile(repoPath, '.env.local', 'TOKEN=local-only\n')
      writeRepoFile(repoPath, '.sol/settings.local.toml', 'version = 1\n')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Configured Worktree',
      })
      assert.equal(response.success, true)
      if (!response.success) return

      assert.equal(response.workspace.worktree?.startingRef, 'HEAD')
      assert.equal(response.workspace.worktree?.setup?.status, 'pending')
      assert.equal(
        readFileSync(path.join(response.workspace.rootPath, '.env.local'), 'utf8'),
        'TOKEN=local-only\n',
      )
      assert.equal(existsSync(path.join(response.workspace.rootPath, '.sol/settings.local.toml')), false)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('a failing archive script blocks worktree deletion', async () => {
  await withSolHome('archive-script', async () => {
    const repoPath = createRepo('archive-script')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      writeRepoFile(repoPath, '.sol/settings.toml', [
        'version = 1',
        '[scripts]',
        'archive = "printf attempted > archive-attempted; exit 23"',
        '',
      ].join('\n'))
      commitAll(repoPath, 'initial commit')
      const created = await createSolWorktree({ sourceProjectPath: repoPath, label: 'Archive Failure' })
      assert.equal(created.success, true)
      if (!created.success) return

      const deleted = await deleteSolWorktree({ workspaceId: created.workspace.id })
      assert.equal(deleted.success, false)
      assert.equal(existsSync(created.workspace.rootPath), true)
      assert.equal(existsSync(path.join(created.workspace.rootPath, 'archive-attempted')), true)
      assert.equal(
        listSolWorktrees().worktrees.find((record) => record.id === created.workspace.id)?.worktree?.status,
        'failed',
      )
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('lowercase head starting refs are normalized to HEAD', async () => {
  await withSolHome('lower-head', async () => {
    const repoPath = createRepo('lower-head')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Lowercase Head',
        startingRef: 'head',
      })

      assert.equal(response.success, true)
      if (!response.success) return
      assert.equal(response.workspace.worktree?.startingRef, 'HEAD')
      assert.equal(readFileSync(path.join(response.workspace.rootPath, 'tracked.txt'), 'utf8'), 'base\n')
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('unborn repositories return a friendly invalid HEAD error without leaking directories', async () => {
  await withSolHome('unborn', async (solHome) => {
    const repoPath = createRepo('unborn')
    try {
      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Unborn Head',
      })

      assert.equal(response.success, false)
      if (response.success) return
      assert.equal(response.errorType, 'invalid-starting-ref')
      assert.match(response.error, /no HEAD commit/i)
      assert.equal(listSolWorktrees().worktrees.length, 0)

      // A failed ref check must not leave an orphaned allocation directory.
      const worktreesRoot = path.join(solHome, 'worktrees')
      const leakedDirs = existsSync(worktreesRoot)
        ? readdirSync(worktreesRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory())
        : []
      assert.deepEqual(leakedDirs, [])
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('working-tree state copies tracked, staged, and untracked files without touching the source index', async () => {
  await withSolHome('dirty', async () => {
    const repoPath = createRepo('dirty')
    try {
      writeRepoFile(repoPath, '.gitignore', 'ignored.log\n')
      writeRepoFile(repoPath, 'tracked.txt', 'base tracked\n')
      writeRepoFile(repoPath, 'staged.txt', 'base staged\n')
      commitAll(repoPath, 'initial commit')

      writeRepoFile(repoPath, 'tracked.txt', 'dirty tracked\n')
      writeRepoFile(repoPath, 'staged.txt', 'staged index\n')
      git(repoPath, ['add', 'staged.txt'])
      writeRepoFile(repoPath, 'staged.txt', 'dirty staged worktree\n')
      writeRepoFile(repoPath, 'new.txt', 'new file\n')
      writeRepoFile(repoPath, 'ignored.log', 'ignored\n')

      const statusBefore = git(repoPath, ['status', '--porcelain=v1'])
      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Dirty Copy',
        startingState: 'working-tree',
      })
      const statusAfter = git(repoPath, ['status', '--porcelain=v1'])

      assert.equal(response.success, true)
      assert.equal(statusAfter, statusBefore)
      if (!response.success) return

      const workspaceRoot = response.workspace.rootPath
      assert.equal(readFileSync(path.join(workspaceRoot, 'tracked.txt'), 'utf8'), 'dirty tracked\n')
      assert.equal(readFileSync(path.join(workspaceRoot, 'staged.txt'), 'utf8'), 'dirty staged worktree\n')
      assert.equal(readFileSync(path.join(workspaceRoot, 'new.txt'), 'utf8'), 'new file\n')
      assert.equal(existsSync(path.join(workspaceRoot, 'ignored.log')), false)
      assert.match(statusAfter, / M tracked\.txt/)
      assert.match(statusAfter, /MM staged\.txt/)
      assert.match(statusAfter, /\?\? new\.txt/)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('patch conflicts leave a failed worktree record for recovery', async () => {
  await withSolHome('failed', async () => {
    const repoPath = createRepo('failed')
    try {
      writeRepoFile(repoPath, 'file.txt', 'base\n')
      const baseRef = commitAll(repoPath, 'base commit')
      writeRepoFile(repoPath, 'file.txt', 'head\n')
      commitAll(repoPath, 'head commit')
      writeRepoFile(repoPath, 'file.txt', 'dirty\n')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Conflicting Copy',
        startingRef: baseRef,
        startingState: 'working-tree',
      })

      assert.equal(response.success, false)
      if (response.success) return
      assert.equal(response.errorType, 'git-command-failed')

      const worktrees = listSolWorktrees().worktrees
      assert.equal(worktrees.length, 1)
      assert.equal(worktrees[0]?.worktree?.status, 'failed')
      assert.equal(worktrees[0]?.worktree?.createdBy, 'sol')
      assert.equal(worktrees[0]?.worktree?.startingState, 'working-tree')
      assert.equal(typeof worktrees[0]?.worktree?.errorMessage, 'string')
      assert.ok(worktrees[0]?.worktree?.path)
      assert.equal(existsSync(worktrees[0]!.worktree!.path), true)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('delete removes a Radius-managed Git worktree and its metadata', async () => {
  await withSolHome('delete', async () => {
    const repoPath = createRepo('delete')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Delete Me',
        startingState: 'head',
      })
      assert.equal(response.success, true)
      if (!response.success) return

      const worktreePath = response.workspace.worktree?.path
      assert.ok(worktreePath)
      assert.equal(existsSync(worktreePath), true)

      const deleteResponse = await deleteSolWorktree({ workspaceId: response.workspace.id })
      assert.equal(deleteResponse.success, true)
      assert.equal(existsSync(worktreePath), false)
      assert.equal(listSolWorktrees().worktrees.length, 0)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('session archive snapshots dirty state, removes the worktree, and restores it', async () => {
  await withSolHome('archive-session', async (solHome) => {
    const repoPath = createRepo('archive-session')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      writeRepoFile(repoPath, 'staged.txt', 'base staged\n')
      commitAll(repoPath, 'initial commit')

      const created = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Session History',
        origin: 'session',
      })
      assert.equal(created.success, true)
      if (!created.success) return
      const originalPath = created.workspace.rootPath
      writeRepoFile(originalPath, 'tracked.txt', 'dirty tracked\n')
      writeRepoFile(originalPath, 'staged.txt', 'staged change\n')
      git(originalPath, ['add', 'staged.txt'])
      writeRepoFile(originalPath, 'untracked.txt', 'dirty untracked\n')

      const archived = await archiveSolWorktreeForHistory({
        workspaceId: created.workspace.id,
      })
      assert.equal(archived.success, true)
      if (!archived.success) return
      assert.equal(archived.worktreeRemoved, true)
      const snapshotId = archived.snapshotId
      assert.ok(snapshotId)
      assert.equal(existsSync(originalPath), false)
      assert.equal(listSolWorktrees().worktrees.length, 0)
      assert.equal(
        git(repoPath, ['rev-parse', `refs/sol/archives/${snapshotId}`]).trim().length,
        40,
      )
      assert.equal(
        existsSync(path.join(solHome, 'worktrees', 'archives', `${snapshotId}.json`)),
        true,
      )

      const restored = await restoreSolWorktreeFromHistory(snapshotId)
      assert.equal(restored.success, true)
      if (!restored.success) return
      assert.equal(restored.workspace.worktree?.origin, 'session')
      assert.equal(readFileSync(path.join(restored.workspace.rootPath, 'tracked.txt'), 'utf8'), 'dirty tracked\n')
      assert.equal(readFileSync(path.join(restored.workspace.rootPath, 'staged.txt'), 'utf8'), 'staged change\n')
      assert.equal(readFileSync(path.join(restored.workspace.rootPath, 'untracked.txt'), 'utf8'), 'dirty untracked\n')
      const restoredStatus = git(restored.workspace.rootPath, ['status', '--porcelain=v1'])
      assert.match(restoredStatus, /^ M tracked\.txt$/m)
      assert.match(restoredStatus, /^M  staged\.txt$/m)
      assert.match(restoredStatus, /^\?\? untracked\.txt$/m)
      assert.throws(() => git(repoPath, ['show-ref', '--verify', `refs/sol/archives/${snapshotId}`]))
      assert.equal(
        existsSync(path.join(solHome, 'worktrees', 'archives', `${snapshotId}.json`)),
        false,
      )
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('startDeletingSolWorktree returns after queuing deletion and exposes completion', async () => {
  await withSolHome('start-delete', async () => {
    const repoPath = createRepo('start-delete')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Delete In Background',
        startingState: 'head',
      })
      assert.equal(response.success, true)
      if (!response.success) return

      const worktreePath = response.workspace.worktree?.path
      assert.ok(worktreePath)

      const deletion = startDeletingSolWorktree({ workspaceId: response.workspace.id })
      assert.equal(deletion.response.success, true)
      assert.ok(deletion.completion)

      const completion = await deletion.completion
      assert.equal(completion.success, true)
      assert.equal(existsSync(worktreePath), false)
      assert.equal(listSolWorktrees().worktrees.length, 0)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('cleanup keeps protected worktrees and prunes older ownerless ready session worktrees over the keep count', async () => {
  await withSolHome('cleanup', async () => {
    const repoPath = createRepo('cleanup')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      for (let index = 0; index < 11; index += 1) {
        const response = await createSolWorktree({
          sourceProjectPath: repoPath,
          label: `Cleanup ${index}`,
          startingState: 'head',
          origin: 'session',
        })
        assert.equal(response.success, true)
      }
      _clearNewbornWorktreeProtectionsForTests()

      const protectedWorkspace = listSolWorktrees().worktrees.at(-1)
      assert.ok(protectedWorkspace)
      const protectedCleanup = await cleanupSolWorktrees({
        protectedRootPaths: [protectedWorkspace.rootPath],
      })
      assert.equal(protectedCleanup.deletedCount, 0)
      assert.equal(listSolWorktrees().worktrees.length, 11)

      const cleanup = await cleanupSolWorktrees()
      assert.equal(cleanup.deletedCount, 1)
      const remaining = listSolWorktrees().worktrees
      assert.equal(remaining.length, 10)
      assert.equal(remaining.every((record) => record.worktree?.status === 'ready'), true)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('cleanup never prunes user-saved worktrees, even beyond the keep count', async () => {
  await withSolHome('cleanup-user', async () => {
    const repoPath = createRepo('cleanup-user')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      for (let index = 0; index < 12; index += 1) {
        // Default origin is user-saved; these are "permanent" worktrees.
        const response = await createSolWorktree({
          sourceProjectPath: repoPath,
          label: `Saved ${index}`,
          startingState: 'head',
        })
        assert.equal(response.success, true)
        if (!response.success) return
        assert.equal(response.workspace.worktree?.origin, 'user')
      }
      _clearNewbornWorktreeProtectionsForTests()

      const cleanup = await cleanupSolWorktrees()
      assert.equal(cleanup.deletedCount, 0)
      assert.equal(listSolWorktrees().worktrees.length, 12)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('cleanup does not resurrect a worktree deleted while it was awaiting Git removal', async () => {
  await withSolHome('cleanup-race', async () => {
    const repoPath = createRepo('cleanup-race')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      // 20 session worktrees keep 10 and prune the oldest 10. The single
      // explicit delete below finishes well before cleanup's 10 sequential Git
      // removals, so cleanup's final write lands after the record is gone —
      // exactly the ordering that a stale pre-await snapshot would resurrect.
      for (let index = 0; index < 20; index += 1) {
        const response = await createSolWorktree({
          sourceProjectPath: repoPath,
          label: `Race ${index}`,
          startingState: 'head',
          origin: 'session',
        })
        assert.equal(response.success, true)
      }
      _clearNewbornWorktreeProtectionsForTests()

      // Explicitly delete one of the kept (newest) worktrees — not a cleanup
      // prune candidate — while cleanup is mid-flight.
      const explicitlyDeleted = listSolWorktrees().worktrees[0]
      assert.ok(explicitlyDeleted)
      const deletedPath = explicitlyDeleted.worktree?.path
      assert.ok(deletedPath)

      // Start cleanup first so it captures its snapshot before the explicit
      // delete removes the record, then let the explicit delete settle.
      const cleanupPromise = cleanupSolWorktrees()
      const deletion = await deleteSolWorktree({ workspaceId: explicitlyDeleted.id })
      assert.equal(deletion.success, true)
      const cleanup = await cleanupPromise
      assert.equal(cleanup.deletedCount, 10)

      // The explicitly deleted worktree must stay gone from metadata and disk.
      const remaining = listSolWorktrees().worktrees
      assert.equal(remaining.some((record) => record.id === explicitlyDeleted.id), false)
      assert.equal(existsSync(deletedPath), false)
      assert.equal(remaining.length, 9)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('a corrupt primary metadata file falls back to the atomic backup', async () => {
  await withSolHome('backup', async (solHome) => {
    const repoPath = createRepo('backup')
    try {
      writeRepoFile(repoPath, 'tracked.txt', 'base\n')
      commitAll(repoPath, 'initial commit')

      const response = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Backed Up',
        startingState: 'head',
      })
      assert.equal(response.success, true)
      if (!response.success) return

      const metadataFile = path.join(solHome, 'worktrees', 'worktrees.json')
      const backupFile = `${metadataFile}.bak`
      assert.equal(existsSync(backupFile), true)

      // Corrupt the primary; the backup must keep records readable.
      writeFileSync(metadataFile, '{ not valid json', 'utf8')
      const worktrees = listSolWorktrees().worktrees
      assert.equal(worktrees.length, 1)
      assert.equal(worktrees[0]?.id, response.workspace.id)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})
