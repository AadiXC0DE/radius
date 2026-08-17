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
  _setRecentWorkspacesBroadcasterForTests,
  _setRecentWorkspacesArchiveDeletionHookForTests,
  _setRecentWorkspacesStateWriteHookForTests,
  clearRecentWorkspaces,
  deleteArchivedWorkspace,
  listRecentWorkspaces,
  recordRecentWorkspaceOpen,
  removeRecentWorkspace,
  restoreArchivedWorkspace,
} from '../../src/main/features/workspaces/recent-workspaces-service.ts'
import {
  createSolWorktree,
  listSolWorktrees,
  updateSolWorktreeBranch,
} from '../../src/main/features/worktrees/worktree-service.ts'
import type { BrowserShellWorkspaceRecord } from '../../src/shared/worktrees/contracts.ts'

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

function createRepo(prefix: string): string {
  const repoPath = mkdtempSync(path.join(tmpdir(), `sol-recent-workspaces-repo-${prefix}-`))
  git(repoPath, ['init'])
  git(repoPath, ['config', 'user.name', 'Radius Test'])
  git(repoPath, ['config', 'user.email', 'sol-test@example.com'])
  git(repoPath, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(path.join(repoPath, 'tracked.txt'), 'base\n', 'utf8')
  git(repoPath, ['add', '.'])
  git(repoPath, ['commit', '-m', 'initial commit', '--no-gpg-sign'])
  return repoPath
}

async function withSolHome<T>(prefix: string, action: (solHome: string) => Promise<T> | T): Promise<T> {
  const previousHome = process.env.SOL_BROWSER_HOME
  const solHome = mkdtempSync(path.join(tmpdir(), `sol-recent-workspaces-${prefix}-`))
  process.env.SOL_BROWSER_HOME = solHome
  _setRecentWorkspacesBroadcasterForTests(() => {})
  try {
    return await action(solHome)
  } finally {
    _setRecentWorkspacesBroadcasterForTests(null)
    _setRecentWorkspacesArchiveDeletionHookForTests(null)
    _setRecentWorkspacesStateWriteHookForTests(null)
    if (previousHome === undefined) {
      delete process.env.SOL_BROWSER_HOME
    } else {
      process.env.SOL_BROWSER_HOME = previousHome
    }
    rmSync(solHome, { recursive: true, force: true })
  }
}

function writeWorktreeMetadata(solHome: string, records: BrowserShellWorkspaceRecord[]): void {
  const worktreesRoot = path.join(solHome, 'worktrees')
  mkdirSync(worktreesRoot, { recursive: true })
  writeFileSync(path.join(worktreesRoot, 'worktrees.json'), `${JSON.stringify(records, null, 2)}\n`, 'utf8')
}

test('recent workspace opens persist to Radius state with a backup file', async () => {
  await withSolHome('persist', (solHome) => {
    const firstPath = path.join(solHome, 'projects', 'alpha')
    const secondPath = path.join(solHome, 'projects', 'beta')

    recordRecentWorkspaceOpen({ path: firstPath, name: 'Alpha', lastOpened: 100 })
    recordRecentWorkspaceOpen({ path: secondPath, name: 'Beta', lastOpened: 200 })
    recordRecentWorkspaceOpen({ path: firstPath, name: 'Alpha Renamed', lastOpened: 300 })

    const response = listRecentWorkspaces()
    assert.deepEqual(
      response.recentWorkspaces.map((entry) => [entry.path, entry.name, entry.lastOpened]),
      [
        [firstPath, 'Alpha Renamed', 300],
        [secondPath, 'Beta', 200],
      ],
    )

    const statePath = path.join(solHome, 'state', 'recent-workspaces.json')
    assert.equal(existsSync(statePath), true)
    assert.equal(existsSync(`${statePath}.bak`), true)
    const persisted = JSON.parse(readFileSync(statePath, 'utf8')) as {
      recentWorkspaces: Array<{ path: string }>
    }
    assert.deepEqual(persisted.recentWorkspaces.map((entry) => entry.path), [firstPath, secondPath])
  })
})

test('archive write failure discards the prepared snapshot and keeps the session worktree', async () => {
  await withSolHome('archive-write-failure', async (solHome) => {
    const repoPath = createRepo('archive-write-failure')
    try {
      const created = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Archive Write Failure',
        origin: 'session',
      })
      assert.equal(created.success, true)
      if (!created.success) return
      writeFileSync(path.join(created.workspace.rootPath, 'tracked.txt'), 'dirty\n', 'utf8')

      _setRecentWorkspacesStateWriteHookForTests(() => {
        throw new Error('injected recent-workspaces write failure')
      })
      await assert.rejects(
        removeRecentWorkspace({ path: created.workspace.rootPath }),
        /injected recent-workspaces write failure/,
      )
      _setRecentWorkspacesStateWriteHookForTests(null)

      assert.equal(existsSync(created.workspace.rootPath), true)
      assert.equal(listSolWorktrees().worktrees.some((entry) => entry.id === created.workspace.id), true)
      const archivesRoot = path.join(solHome, 'worktrees', 'archives')
      assert.deepEqual(existsSync(archivesRoot) ? readdirSync(archivesRoot) : [], [])
      assert.equal(git(repoPath, ['for-each-ref', '--format=%(refname)', 'refs/sol/archives']).trim(), '')
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('archive deletion failure rolls history back to the live session worktree', async () => {
  await withSolHome('archive-delete-failure', async (solHome) => {
    const repoPath = createRepo('archive-delete-failure')
    try {
      const created = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Archive Delete Failure',
        origin: 'session',
      })
      assert.equal(created.success, true)
      if (!created.success) return
      writeFileSync(path.join(created.workspace.rootPath, 'tracked.txt'), 'dirty\n', 'utf8')

      _setRecentWorkspacesArchiveDeletionHookForTests(async () => ({
        success: false,
        error: 'injected worktree deletion failure',
        errorType: 'git-command-failed',
      }))
      const response = await removeRecentWorkspace({ path: created.workspace.rootPath })
      _setRecentWorkspacesArchiveDeletionHookForTests(null)

      assert.deepEqual(response.archivedWorkspaces, [])
      assert.deepEqual(
        response.recentWorkspaces.map((entry) => entry.path),
        [created.workspace.rootPath],
      )
      assert.equal(existsSync(created.workspace.rootPath), true)
      assert.equal(
        listSolWorktrees().worktrees.find((entry) => entry.id === created.workspace.id)?.worktree?.status,
        'ready',
      )
      assert.deepEqual(readdirSync(path.join(solHome, 'worktrees', 'archives')), [])
      assert.equal(git(repoPath, ['for-each-ref', '--format=%(refname)', 'refs/sol/archives']).trim(), '')
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('restore write failure removes the recreated worktree and retains archive history', async () => {
  await withSolHome('restore-write-failure', async (solHome) => {
    const repoPath = createRepo('restore-write-failure')
    try {
      const created = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Restore Write Failure',
        origin: 'session',
      })
      assert.equal(created.success, true)
      if (!created.success) return
      await removeRecentWorkspace({ path: created.workspace.rootPath })
      assert.equal(listSolWorktrees().worktrees.length, 0)

      _setRecentWorkspacesStateWriteHookForTests(() => {
        throw new Error('injected recent-workspaces write failure')
      })
      await assert.rejects(
        restoreArchivedWorkspace({ path: created.workspace.rootPath }),
        /injected recent-workspaces write failure/,
      )
      _setRecentWorkspacesStateWriteHookForTests(null)

      assert.equal(listSolWorktrees().worktrees.length, 0)
      assert.deepEqual(
        listRecentWorkspaces().archivedWorkspaces.map((entry) => entry.path),
        [created.workspace.rootPath],
      )
      assert.equal(readdirSync(path.join(solHome, 'worktrees', 'archives')).length, 1)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('delete write failure leaves the archived snapshot available', async () => {
  await withSolHome('delete-write-failure', async (solHome) => {
    const repoPath = createRepo('delete-write-failure')
    try {
      const created = await createSolWorktree({
        sourceProjectPath: repoPath,
        label: 'Delete Write Failure',
        origin: 'session',
      })
      assert.equal(created.success, true)
      if (!created.success) return
      await removeRecentWorkspace({ path: created.workspace.rootPath })

      _setRecentWorkspacesStateWriteHookForTests(() => {
        throw new Error('injected recent-workspaces write failure')
      })
      await assert.rejects(
        deleteArchivedWorkspace({ path: created.workspace.rootPath }),
        /injected recent-workspaces write failure/,
      )
      _setRecentWorkspacesStateWriteHookForTests(null)

      assert.deepEqual(
        listRecentWorkspaces().archivedWorkspaces.map((entry) => entry.path),
        [created.workspace.rootPath],
      )
      assert.equal(readdirSync(path.join(solHome, 'worktrees', 'archives')).length, 1)
    } finally {
      rmSync(repoPath, { recursive: true, force: true })
    }
  })
})

test('recent workspace list includes durable worktree metadata even before explicit open', async () => {
  await withSolHome('worktree-merge', (solHome) => {
    const worktreeRoot = path.join(solHome, 'worktrees', 'abcd1234', 'inspector')
    const workspace: BrowserShellWorkspaceRecord = {
      id: `worktree:${encodeURIComponent(worktreeRoot)}`,
      kind: 'worktree',
      rootPath: worktreeRoot,
      label: 'solWorktrees',
      createdAt: 10,
      lastUsedAt: 20,
      updatedAt: 30,
      sourceProjectPath: '/Users/example/inspector',
      worktree: {
        path: worktreeRoot,
        gitRoot: '/Users/example/inspector',
        branch: 'codex/archive-hover',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'ready',
      },
    }
    writeWorktreeMetadata(solHome, [workspace])

    const response = listRecentWorkspaces()
    assert.deepEqual(response.recentWorkspaces, [{
      path: worktreeRoot,
      name: 'solWorktrees',
      lastOpened: 20,
      kind: 'worktree',
      branch: 'codex/archive-hover',
      workspaceId: workspace.id,
      sourceProjectPath: '/Users/example/inspector',
      worktreeOrigin: 'user',
    }])
  })
})

test('recent workspace list reflects branch metadata refreshed by Git status', async () => {
  await withSolHome('worktree-branch-refresh', (solHome) => {
    const worktreeRoot = path.join(solHome, 'worktrees', 'branch1234', 'inspector')
    const workspace: BrowserShellWorkspaceRecord = {
      id: `worktree:${encodeURIComponent(worktreeRoot)}`,
      kind: 'worktree',
      rootPath: worktreeRoot,
      label: 'Branch Worktree',
      createdAt: 10,
      lastUsedAt: 20,
      updatedAt: 30,
      worktree: {
        path: worktreeRoot,
        gitRoot: '/Users/example/inspector',
        branch: 'old-branch',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'ready',
      },
    }
    writeWorktreeMetadata(solHome, [workspace])

    updateSolWorktreeBranch({ rootPath: worktreeRoot, branch: 'new-branch' })

    assert.equal(listRecentWorkspaces().recentWorkspaces[0]?.branch, 'new-branch')
    assert.equal(listSolWorktrees().worktrees[0]?.worktree?.branch, 'new-branch')
  })
})

test('recent workspace list hides worktrees while deletion is in progress', async () => {
  await withSolHome('hide-deleting-worktree', (solHome) => {
    const readyRoot = path.join(solHome, 'worktrees', 'ready1234', 'inspector')
    const deletingRoot = path.join(solHome, 'worktrees', 'deleting1234', 'inspector')
    const readyWorkspace: BrowserShellWorkspaceRecord = {
      id: `worktree:${encodeURIComponent(readyRoot)}`,
      kind: 'worktree',
      rootPath: readyRoot,
      label: 'Ready Worktree',
      createdAt: 10,
      lastUsedAt: 20,
      updatedAt: 30,
      worktree: {
        path: readyRoot,
        gitRoot: '/Users/example/inspector',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'ready',
      },
    }
    const deletingWorkspace: BrowserShellWorkspaceRecord = {
      id: `worktree:${encodeURIComponent(deletingRoot)}`,
      kind: 'worktree',
      rootPath: deletingRoot,
      label: 'Deleting Worktree',
      createdAt: 40,
      lastUsedAt: 50,
      updatedAt: 60,
      worktree: {
        path: deletingRoot,
        gitRoot: '/Users/example/inspector',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'deleting',
      },
    }
    writeWorktreeMetadata(solHome, [readyWorkspace, deletingWorkspace])
    recordRecentWorkspaceOpen({
      path: deletingRoot,
      name: 'Deleting Worktree',
      lastOpened: 100,
      kind: 'worktree',
      workspaceId: deletingWorkspace.id,
    })

    const response = listRecentWorkspaces()
    assert.deepEqual(response.recentWorkspaces.map((entry) => entry.path), [readyRoot])
  })
})

test('recording a worktree open updates worktree last-used metadata', async () => {
  await withSolHome('touch-worktree', (solHome) => {
    const worktreeRoot = path.join(solHome, 'worktrees', 'abcd1234', 'inspector')
    const workspace: BrowserShellWorkspaceRecord = {
      id: `worktree:${encodeURIComponent(worktreeRoot)}`,
      kind: 'worktree',
      rootPath: worktreeRoot,
      label: 'Original Label',
      createdAt: 1,
      lastUsedAt: 1,
      updatedAt: 1,
      sourceProjectPath: '/Users/example/inspector',
      worktree: {
        path: worktreeRoot,
        gitRoot: '/Users/example/inspector',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'ready',
      },
    }
    writeWorktreeMetadata(solHome, [workspace])

    recordRecentWorkspaceOpen({
      path: worktreeRoot,
      name: 'Recent Label',
      lastOpened: 50,
      kind: 'worktree',
      workspaceId: workspace.id,
      sourceProjectPath: workspace.sourceProjectPath,
    })

    const metadata = JSON.parse(
      readFileSync(path.join(solHome, 'worktrees', 'worktrees.json'), 'utf8'),
    ) as BrowserShellWorkspaceRecord[]
    assert.equal(metadata[0]?.lastUsedAt !== undefined && metadata[0].lastUsedAt > 1, true)

    const response = listRecentWorkspaces()
    assert.equal(response.recentWorkspaces[0]?.name, 'Original Label')
    assert.equal(response.recentWorkspaces[0]?.workspaceId, workspace.id)
  })
})

test('clearing explicit recents keeps worktree candidates available', async () => {
  await withSolHome('clear-keeps-worktree', (solHome) => {
    const projectPath = path.join(solHome, 'projects', 'alpha')
    const worktreeRoot = path.join(solHome, 'worktrees', 'abcd1234', 'inspector')
    writeWorktreeMetadata(solHome, [{
      id: `worktree:${encodeURIComponent(worktreeRoot)}`,
      kind: 'worktree',
      rootPath: worktreeRoot,
      label: 'Worktree',
      createdAt: 1,
      lastUsedAt: 2,
      updatedAt: 2,
      worktree: {
        path: worktreeRoot,
        gitRoot: '/Users/example/inspector',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'ready',
      },
    }])
    recordRecentWorkspaceOpen({ path: projectPath, name: 'Alpha', lastOpened: 10 })

    clearRecentWorkspaces()

    assert.deepEqual(listRecentWorkspaces().recentWorkspaces.map((entry) => entry.path), [worktreeRoot])
  })
})

test('archiving a permanent worktree moves it to history without deleting it', async () => {
  await withSolHome('archive-worktree', async (solHome) => {
    const worktreeRoot = path.join(solHome, 'worktrees', 'abcd1234', 'inspector')
    const workspace: BrowserShellWorkspaceRecord = {
      id: `worktree:${encodeURIComponent(worktreeRoot)}`,
      kind: 'worktree',
      rootPath: worktreeRoot,
      label: 'Archived Worktree',
      createdAt: 1,
      lastUsedAt: 2,
      updatedAt: 2,
      worktree: {
        path: worktreeRoot,
        gitRoot: '/Users/example/inspector',
        managedBy: 'sol',
        createdBy: 'sol',
        status: 'ready',
      },
    }
    writeWorktreeMetadata(solHome, [workspace])

    await removeRecentWorkspace({ path: worktreeRoot })
    assert.deepEqual(listRecentWorkspaces().recentWorkspaces, [])
    assert.deepEqual(
      listRecentWorkspaces().archivedWorkspaces.map((entry) => entry.path),
      [worktreeRoot],
    )

    const persisted = JSON.parse(
      readFileSync(path.join(solHome, 'state', 'recent-workspaces.json'), 'utf8'),
    ) as { archivedWorkspaces: Array<{ path: string; archiveSnapshotId?: string }> }
    assert.deepEqual(persisted.archivedWorkspaces.map((entry) => entry.path), [worktreeRoot])
    assert.equal(persisted.archivedWorkspaces[0]?.archiveSnapshotId, undefined)
    assert.equal(
      existsSync(path.join(solHome, 'worktrees', 'worktrees.json')),
      true,
    )

    await restoreArchivedWorkspace({ path: worktreeRoot })
    assert.deepEqual(
      listRecentWorkspaces().recentWorkspaces.map((entry) => entry.path),
      [worktreeRoot],
    )
    assert.deepEqual(listRecentWorkspaces().archivedWorkspaces, [])
  })
})
