import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  listAvailableProjectGitOpenFileAppsWithDependencies,
  openProjectGitFileWithDependencies,
} from '../../src/main/lib/project-git/open-project-git-file.ts'

test('listAvailableProjectGitOpenFileAppsWithDependencies only returns installed macOS apps', () => {
  const calls: string[][] = []
  const available = listAvailableProjectGitOpenFileAppsWithDependencies({
    platform: 'darwin',
    execFileSync: (_command, args) => {
      calls.push(args)
      if (args[1] !== 'Cursor' && args[1] !== 'Finder') throw new Error('Application not found')
      return Buffer.from('')
    },
  })

  assert.deepEqual(available, ['cursor', 'finder', 'system'])
  assert.deepEqual(calls[0], ['-Ra', 'Cursor'])
  assert.deepEqual(calls.at(-1), ['-Ra', 'Finder'])
})

test('listAvailableProjectGitOpenFileAppsWithDependencies only exposes the system opener off macOS', () => {
  const available = listAvailableProjectGitOpenFileAppsWithDependencies({
    platform: 'linux',
    execFileSync: () => {
      throw new Error('application discovery should not run')
    },
  })

  assert.deepEqual(available, ['system'])
})

test('openProjectGitFileWithDependencies opens the project root and file with the configured macOS editor app', async () => {
  const project = createOpenFileProject()
  try {
    const calls: Array<{ command: string; args: string[]; options: { stdio: 'ignore' } }> = []
    const response = await openProjectGitFileWithDependencies(project, 'src/app.ts', 'vscode', {
      platform: 'darwin',
      execFileSync: (command, args, options) => {
        calls.push({ command, args, options })
        return Buffer.from('')
      },
      openPath: async () => {
        throw new Error('system fallback should not run')
      },
    })

    assert.equal(response.success, true)
    assert.deepEqual(calls, [
      {
        command: 'open',
        args: ['-a', 'Visual Studio Code', project, join(project, 'src/app.ts')],
        options: { stdio: 'ignore' },
      },
    ])
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('openProjectGitFileWithDependencies falls back to system open when the configured macOS editor is unavailable', async () => {
  const project = createOpenFileProject()
  try {
    const calls: Array<{ command: string; args: string[]; options: { stdio: 'ignore' } }> = []
    const openedPaths: string[] = []
    const response = await openProjectGitFileWithDependencies(project, 'src/app.ts', 'cursor', {
      platform: 'darwin',
      execFileSync: (command, args, options) => {
        calls.push({ command, args, options })
        throw new Error('Unable to find application named Cursor')
      },
      openPath: async (targetPath) => {
        openedPaths.push(targetPath)
        return ''
      },
    })

    assert.equal(response.success, true)
    assert.deepEqual(calls, [
      {
        command: 'open',
        args: ['-a', 'Cursor', project, join(project, 'src/app.ts')],
        options: { stdio: 'ignore' },
      },
    ])
    assert.deepEqual(openedPaths, [join(project, 'src/app.ts')])
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('openProjectGitFileWithDependencies reveals the selected file in Finder', async () => {
  const project = createOpenFileProject()
  try {
    const calls: Array<{ command: string; args: string[]; options: { stdio: 'ignore' } }> = []
    const response = await openProjectGitFileWithDependencies(project, 'src/app.ts', 'finder', {
      platform: 'darwin',
      execFileSync: (command, args, options) => {
        calls.push({ command, args, options })
        return Buffer.from('')
      },
      openPath: async () => {
        throw new Error('system fallback should not run')
      },
    })

    assert.equal(response.success, true)
    assert.deepEqual(calls, [
      {
        command: 'open',
        args: ['-R', join(project, 'src/app.ts')],
        options: { stdio: 'ignore' },
      },
    ])
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

function createOpenFileProject(): string {
  const project = mkdtempSync(join(tmpdir(), 'radius-project-git-open-file-'))
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'src/app.ts'), 'console.log("open me")\n')
  return project
}
