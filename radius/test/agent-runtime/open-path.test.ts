import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  openFileInRadiusTab,
  openPathInDefaultApp,
  openUrlInDefaultBrowser,
  systemOpenCommandForPath,
} from '../../src/main/lib/agent-runtime/open-path.ts'

test('openFileInRadiusTab opens an encoded file URL through the host callback', async () => {
  const openedUrls: string[] = []
  const targetPath = '/tmp/Codex settings #1/config.toml'
  await openFileInRadiusTab(targetPath, async (url) => {
    await Promise.resolve()
    openedUrls.push(url)
  })

  assert.deepEqual(openedUrls, ['file:///tmp/Codex%20settings%20%231/config.toml'])
  assert.equal(fileURLToPath(openedUrls[0]!), targetPath)
})

test('openFileInRadiusTab rejects invalid paths received from a harness', async () => {
  const openedUrls: string[] = []
  for (const targetPath of ['', 'config.toml', 'https://example.com', null, {}]) {
    await assert.rejects(
      openFileInRadiusTab(targetPath as string, (url) => { openedUrls.push(url) }),
      /Radius file tabs require an absolute file path/,
    )
  }
  assert.deepEqual(openedUrls, [])
})

test('openFileInRadiusTab propagates tab routing errors', async () => {
  await assert.rejects(
    openFileInRadiusTab('/tmp/config.toml', async () => {
      throw new Error('Unable to open Radius window')
    }),
    /Unable to open Radius window/,
  )
})

function closedChild(code = 0): ChildProcess {
  const child = new EventEmitter() as ChildProcess
  queueMicrotask(() => {
    child.emit('close', code, null)
  })
  return child
}

test('system open command uses the platform file opener', () => {
  assert.deepEqual(systemOpenCommandForPath('/tmp/config.toml', 'darwin'), {
    command: 'open',
    args: ['/tmp/config.toml'],
  })
  assert.deepEqual(systemOpenCommandForPath('/tmp/config.toml', 'linux'), {
    command: 'xdg-open',
    args: ['/tmp/config.toml'],
  })
  assert.deepEqual(systemOpenCommandForPath('C:\\Users\\Radius\\config.toml', 'win32'), {
    command: 'cmd',
    args: ['/c', 'start', '', 'C:\\Users\\Radius\\config.toml'],
  })
})

test('openPathInDefaultApp uses Electron shell when available', async () => {
  const openedPaths: string[] = []
  await openPathInDefaultApp('/tmp/config.toml', {
    loadElectronShell: async () => ({
      openPath: async (targetPath) => {
        openedPaths.push(targetPath)
        return ''
      },
    }),
    spawn: () => {
      throw new Error('fallback opener should not run')
    },
  })

  assert.deepEqual(openedPaths, ['/tmp/config.toml'])
})

test('openPathInDefaultApp falls back to the system opener without Electron shell', async () => {
  const spawned: Array<{ command: string; args: string[]; options: SpawnOptions }> = []
  await openPathInDefaultApp('/tmp/config.toml', {
    platform: 'darwin',
    loadElectronShell: async () => null,
    spawn: (command, args, options) => {
      spawned.push({ command, args, options })
      return closedChild()
    },
  })

  assert.equal(spawned.length, 1)
  assert.equal(spawned[0]?.command, 'open')
  assert.deepEqual(spawned[0]?.args, ['/tmp/config.toml'])
  assert.equal(spawned[0]?.options.stdio, 'ignore')
})

test('openPathInDefaultApp reports Electron shell errors', async () => {
  await assert.rejects(
    () => openPathInDefaultApp('/tmp/missing.toml', {
      loadElectronShell: async () => ({
        openPath: async () => 'no application can open this file',
      }),
      spawn: () => {
        throw new Error('fallback opener should not run')
      },
    }),
    /no application can open this file/,
  )
})

test('openUrlInDefaultBrowser uses Electron shell openExternal when available', async () => {
  const openedUrls: string[] = []
  await openUrlInDefaultBrowser('https://auth.openai.com/oauth/authorize', {
    loadElectronShell: async () => ({
      openPath: async () => '',
      openExternal: async (targetUrl) => {
        openedUrls.push(targetUrl)
      },
    }),
    spawn: () => {
      throw new Error('fallback opener should not run')
    },
  })

  assert.deepEqual(openedUrls, ['https://auth.openai.com/oauth/authorize'])
})

test('openUrlInDefaultBrowser falls back to the system opener without openExternal', async () => {
  const spawned: Array<{ command: string; args: string[]; options: SpawnOptions }> = []
  await openUrlInDefaultBrowser('https://auth.openai.com/oauth/authorize', {
    platform: 'darwin',
    loadElectronShell: async () => ({
      openPath: async () => '',
    }),
    spawn: (command, args, options) => {
      spawned.push({ command, args, options })
      return closedChild()
    },
  })

  assert.equal(spawned.length, 1)
  assert.equal(spawned[0]?.command, 'open')
  assert.deepEqual(spawned[0]?.args, ['https://auth.openai.com/oauth/authorize'])
  assert.equal(spawned[0]?.options.stdio, 'ignore')
})
