import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import type * as WorkOSAuth from '../../src/main/lib/workos-auth'
import type { WorkOSAuthCallbackResult } from '../../src/main/lib/workos-auth/types'

const require = createRequire(import.meta.url)
const { transformSync } = createRequire(require.resolve('tsx/package.json'))('esbuild')

test('onboarding keeps the OAuth retry in the default browser and receives its verification result', async () => {
  const source = readFileSync(new URL('../../src/main/lib/workos-auth/index.ts', import.meta.url), 'utf8')
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as typeof WorkOSAuth }
  const openedUrls: string[] = []
  const safariLaunches: string[][] = []
  let radiusIsDefaultBrowser = false
  const authorizationUrl = 'https://auth.example.test/authorize?state=first'
  const retryUrl = new URL('https://auth.example.test/logout')
  retryUrl.searchParams.set('return_to', 'https://auth.example.test/authorize?state=retry')
  const pendingEmailVerification = {
    email: 'test@example.test',
    pendingAuthenticationToken: 'test-token',
  }
  const dependencies: Record<string, unknown> = {
    electron: {
      app: { isPackaged: true, isDefaultProtocolClient: () => radiusIsDefaultBrowser },
      BrowserWindow: { getAllWindows: () => [] },
      shell: { openExternal: async (url: string) => { openedUrls.push(url) } },
    },
    'node:child_process': {
      execFile: (command: string, args: string[], callback: (error: null) => void) => {
        safariLaunches.push([command, ...args])
        callback(null)
      },
    },
    '@shared/workos-auth/contracts': {},
    './auth': {
      isWorkOSAuthConfigured: () => true,
      isWorkOSAuthCallbackUrl: () => true,
      getSignInUrl: async () => authorizationUrl,
      handleCallbackUrl: async (url: string): Promise<WorkOSAuthCallbackResult> => {
        switch (new URL(url).searchParams.get('state')) {
          case 'first': return { success: false, error: 'Retrying', retryExternalUrl: retryUrl.href }
          case 'retry': return { success: false, error: 'Verification required', pendingEmailVerification }
          default: return { success: false, error: 'State did not match' }
        }
      },
    },
    './debug': {
      getWorkOSAuthDebugContext: () => ({}),
      runWithWorkOSAuthDebugContext: (_context: unknown, run: () => unknown) => run(),
      workOSAuthDebug: () => {},
    },
    './ipc-handlers': { registerWorkOSAuthIpcHandlers: () => {} },
    './scoped-vm-session': { resolveActiveScopedVmClaims: () => null },
  }
  runInNewContext(code, {
    module, exports: module.exports, process: { env: {}, platform: 'darwin' }, URL,
    require: (name: string) => name in dependencies ? dependencies[name] : require(name),
  })

  const auth = module.exports
  auth.registerWorkOSAuthIpcHandlers({ openAuthWindow: async () => assert.fail('OAuth opened a Radius popup') })
  const results: WorkOSAuthCallbackResult[] = []
  const launch = await auth.signInToWorkOSAuth({ provider: 'GitHubOAuth' }, {
    surface: 'nux',
    focusFirstWindowOnCallback: false,
    openInDefaultBrowser: true,
    onExternalCallback: (result) => { results.push(result) },
  })
  assert.ok(launch.success && launch.pendingExternalBrowser)
  assert.deepEqual(openedUrls, [authorizationUrl])

  await auth.handleExternalWorkOSAuthCallbackUrl('radius-workos-auth://callback?code=test&state=unrelated')
  await auth.handleExternalWorkOSAuthCallbackUrl('radius-workos-auth://callback?code=test&state=first')
  assert.deepEqual(openedUrls, [authorizationUrl, retryUrl.href])
  assert.equal(results.length, 0)

  await auth.handleExternalWorkOSAuthCallbackUrl('radius-workos-auth://callback?code=test&state=retry')
  assert.equal(results.length, 1)
  const [result] = results
  assert.ok(!result.success)
  assert.equal(result.pendingEmailVerification, pendingEmailVerification)

  radiusIsDefaultBrowser = true
  const selfDefaultLaunch = await auth.signInToWorkOSAuth({}, { openInDefaultBrowser: true })
  assert.ok(selfDefaultLaunch.success && selfDefaultLaunch.pendingExternalBrowser)
  assert.deepEqual(safariLaunches, [['/usr/bin/open', '-b', 'com.apple.Safari', authorizationUrl]])
  assert.deepEqual(openedUrls, [authorizationUrl, retryUrl.href])
})
