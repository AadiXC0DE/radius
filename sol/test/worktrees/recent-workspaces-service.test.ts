import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  _setRecentWorkspacesBroadcasterForTests,
  clearRecentWorkspaces,
  listRecentWorkspaces,
  recordRecentWorkspaceOpen,
} from '../../src/main/features/workspaces/recent-workspaces-service.ts'
import type { BrowserShellWorkspaceRecord } from '../../src/shared/worktrees/contracts.ts'

async function withSolHome<T>(prefix: string, action: (solHome: string) => Promise<T> | T): Promise<T> {
  const previousHome = process.env.SOL_BROWSER_HOME
  const solHome = mkdtempSync(path.join(tmpdir(), `sol-recent-workspaces-${prefix}-`))
  process.env.SOL_BROWSER_HOME = solHome
  _setRecentWorkspacesBroadcasterForTests(() => {})
  try {
    return await action(solHome)
  } finally {
    _setRecentWorkspacesBroadcasterForTests(null)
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

test('recent workspace opens persist to Sol state with a backup file', async () => {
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
      workspaceId: workspace.id,
      sourceProjectPath: '/Users/example/inspector',
    }])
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
