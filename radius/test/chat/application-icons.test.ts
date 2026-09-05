import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import type { ChatApplicationIconRequest } from '../../src/shared/chat/application-icons'
import { CHAT_RESOLVE_APPLICATION_ICON_CHANNEL } from '../../src/shared/chat/application-icons'

const require = createRequire(import.meta.url)
const compiled = ts.transpileModule(readFileSync(
  new URL('../../src/main/lib/chat/application-icons.ts', import.meta.url), 'utf8',
), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

// Exercise the actual IPC handler while substituting OS/Electron dependencies.
// Native artwork is tested separately against real application bundles.
function harness(options: {
  platform?: string
  native?: ((path: string) => Promise<Buffer | null>) | null
  exists?: boolean
} = {}) {
  let handler: (event: unknown, request: ChatApplicationIconRequest) => Promise<string | null>
  let fileIconCalls = 0
  let nativeLoads = 0
  const paths: string[] = []
  const output = {} as { registerChatApplicationIconHandlers(): void }
  const native = options.native === undefined ? async () => Buffer.from('app-png') : options.native
  runInNewContext(compiled, {
    exports: output,
    Buffer,
    process: { platform: options.platform ?? 'darwin' },
    require: (id: string) => {
      if (id === 'electron') return {
        app: { getFileIcon: async () => {
          fileIconCalls += 1
          return { isEmpty: () => false, toDataURL: () => 'other-platform-icon' }
        } },
        ipcMain: { handle: (channel: string, callback: typeof handler) => {
          assert.equal(channel, CHAT_RESOLVE_APPLICATION_ICON_CHANNEL)
          handler = callback
        } },
      }
      if (id === '../native/load-native-module') return {
        loadNativeModule: (dir: string, file: string) => {
          nativeLoads += 1
          assert.equal(dir, 'macos-application-icon')
          assert.equal(file, 'application_icon_bridge.node')
          return native ? { getApplicationIcon: async (path: string) => {
            paths.push(path)
            return native(path)
          } } : null
        },
      }
      if (id === 'node:fs') return { existsSync: (path: string) => (
        options.exists !== false && path === '/Applications/Slashy.app'
      ) }
      if (id === 'node:child_process') return {
        execFile: Object.assign(() => {}, {
          [promisify.custom]: async (file: string, args: string[]) => {
            assert.equal(file, '/usr/bin/mdfind')
            assert.match(args[0], /com\.slashy\.email|Slashy/)
            return { stdout: '/Applications/Slashy.app\n', stderr: '' }
          },
        }),
      }
      if (id === '@shared/chat/application-icons') return { CHAT_RESOLVE_APPLICATION_ICON_CHANNEL }
      return require(id)
    },
  })
  output.registerChatApplicationIconHandlers()
  return {
    resolve: (request: ChatApplicationIconRequest) => handler(undefined, request),
    paths,
    fileIconCalls: () => fileIconCalls,
    nativeLoads: () => nativeLoads,
  }
}

test('macOS app names use per-bundle PNGs, never Electron content-type icons', async () => {
  const h = harness()
  assert.equal(await h.resolve({ applicationName: 'Slashy' }), `data:image/png;base64,${Buffer.from('app-png').toString('base64')}`)
  assert.deepEqual(h.paths, ['/Applications/Slashy.app'])
  assert.equal(h.fileIconCalls(), 0)
})

test('completed computer-use events resolve their bundle ID to the same application', async () => {
  const h = harness()
  assert.equal(await h.resolve({ applicationId: 'com.slashy.email' }), await h.resolve({ applicationName: 'Slashy' }))
  assert.deepEqual(h.paths, ['/Applications/Slashy.app', '/Applications/Slashy.app'])
  assert.equal(h.fileIconCalls(), 0)
})

test('concurrent and repeated requests share the in-flight icon lookup', async () => {
  const h = harness()
  const request = { applicationName: ' Slashy ' }
  const first = h.resolve(request)
  assert.equal(h.resolve(request), first)
  const icon = await first
  assert.equal(await h.resolve({ applicationName: 'Slashy' }), icon)
  assert.equal(h.paths.length, 1)
})

test('missing native helper, empty artwork, and native errors preserve the null fallback', async () => {
  for (const native of [null, async () => null, async () => Buffer.alloc(0), async () => { throw new Error('unavailable') }]) {
    const h = harness({ native })
    assert.equal(await h.resolve({ applicationName: 'Slashy' }), null)
    assert.equal(h.fileIconCalls(), 0, 'must not disguise failure with the generic app icon')
  }
})

test('missing bundles and empty identity do not invoke native icon lookup', async () => {
  const h = harness({ exists: false })
  assert.equal(await h.resolve({ applicationName: 'Slashy' }), null)
  assert.equal(await h.resolve({}), null)
  assert.equal(await h.resolve({ applicationName: '  ' }), null)
  assert.equal(h.nativeLoads(), 0)
})

test('non-macOS keeps the existing Electron icon lookup', async () => {
  const h = harness({ platform: 'linux' })
  assert.equal(await h.resolve({ applicationName: 'Slashy' }), 'other-platform-icon')
  assert.equal(h.fileIconCalls(), 1)
  assert.equal(h.nativeLoads(), 0)
})
