import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const ast = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true)
function run(names: string[], context: Record<string, unknown>) {
  const functions = names.map(name => ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)!.getText(ast)).join('\n')
  runInNewContext(ts.transpileModule(`${functions}\n${names.map(name => `exports.${name}=${name}`).join(';')}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
}

for (const count of [1, 2, 4]) test(`reauth restores ${count} saved roots without duplicating its auth host`, async () => {
  const created: string[] = []
  const exports = {} as { restoreProfileBrowserWindows: (profile: string, windows: unknown[], alreadyRestored: unknown) => Promise<number> }
  run(['restoreProfileBrowserWindows'], {
    exports, startupDebug: () => {}, waitForRestoredBrowserWindowExtensions: async () => {},
    createAndRegisterManagedWindow: (options: { tabSessionWindowId: string }) => created.push(options.tabSessionWindowId),
  })
  const windows = Array.from({ length: count }, (_, i) => ({ id: `window-${i}`, tabs: [], groups: [], activeTabId: null }))
  assert.equal(await exports.restoreProfileBrowserWindows('profile-a', windows, { profileId: 'profile-a', sessionId: 'window-0' }), count)
  assert.deepEqual(created, windows.slice(1).map(window => window.id))
})

test('same session ID in another profile is not incorrectly excluded', async () => {
  const created: string[] = []
  const exports = {} as { restoreProfileBrowserWindows: (profile: string, windows: unknown[], alreadyRestored: unknown) => Promise<number> }
  run(['restoreProfileBrowserWindows'], { exports, startupDebug: () => {}, waitForRestoredBrowserWindowExtensions: async () => {},
    createAndRegisterManagedWindow: (options: { tabSessionWindowId: string }) => created.push(options.tabSessionWindowId) })
  await exports.restoreProfileBrowserWindows('profile-b', [{ id: 'window-0', tabs: [], groups: [], activeTabId: null }], { profileId: 'profile-a', sessionId: 'window-0' })
  assert.deepEqual(created, ['window-0'])
})

test('returning startup continues normal restoration after native auth owns one browser', async () => {
  const calls: unknown[] = []
  const host = { id: 42, isDestroyed: () => false }
  const exports = {} as { restoreStartupNuxOrInitialBrowserWindows: (stored: boolean) => Promise<void> }
  run(['restoreStartupNuxOrInitialBrowserWindows'], {
    exports, console, process: { env: {} }, SKIP_STARTUP_NUX_ENV: 'SKIP', appQuitRequested: false,
    hasCompletedNativeNuxStartup: () => true, nativeNuxBootstrapStore: () => ({ complete() {} }),
    retireCompletedNuxBootstrapProfile: async () => {}, shouldPlayNativeNuxOnStartup: () => false,
    startupNativeAuthMode: async () => 'reauth', getWorkOSAuthSession: async () => ({ authenticated: false }),
    startupDebug: () => {}, playStartupNativeNux: async (_mode: string, onBrowser?: (window: unknown) => void) => { onBrowser?.(host); return true },
    BrowserWindow: { getAllWindows: () => [host] }, getWindowContext: () => ({ mode: 'browser' }),
    profileWindowManager: { getWindowProfileId: () => 'profile-a' }, getTabSessionWindowId: () => 'window-0',
    shouldSeedNativeNuxGettingStartedTabs: () => assert.fail('Completed profile must not seed education'),
    restoreInitialBrowserWindows: async (options: unknown) => { calls.push(JSON.parse(JSON.stringify(options))); return false },
  })
  await exports.restoreStartupNuxOrInitialBrowserWindows(true)
  assert.deepEqual(calls, [{ seedGettingStartedTabs: false, alreadyRestored: { profileId: 'profile-a', sessionId: 'window-0' } }])
})

test('update-restart keeps its full restore intent while reusing the exact auth root', async () => {
  const created: string[] = []
  const exports = {} as { restoreUpdateRestartBrowserWindows: (alreadyRestored: unknown) => Promise<boolean> }
  const windows = ['window-0', 'window-1', 'window-2'].map(tabSessionWindowId => ({ profileId: 'profile-a', tabSessionWindowId,
    snapshot: { tabs: [], groups: [], activeTabId: null } }))
  run(['restoreProfileBrowserWindows', 'restoreUpdateRestartBrowserWindows'], {
    exports, startupDebug: () => {}, readLastActiveSpace: () => 'space-a',
    consumeUpdateRestartRestoreIntent: () => ({ windows, createdAt: 1 }),
    profileIdShouldPersistBrowserState: () => true, profileRegistry: { getProfile: () => ({ id: 'profile-a' }) },
    spaceRegistry: { spaceForSession: () => null, get: () => undefined },
    reserveBrowserSessionRestore: () => {}, waitForRestoredBrowserWindowExtensions: async () => {},
    createAndRegisterManagedWindow: (options: { tabSessionWindowId: string }) => created.push(options.tabSessionWindowId),
  })
  assert.equal(await exports.restoreUpdateRestartBrowserWindows({ profileId: 'profile-a', sessionId: 'window-0' }), true)
  assert.deepEqual(created, ['window-1', 'window-2'])
})

test('empty saved catalog does not duplicate a newly created live reauth root', async () => {
  const exports = {} as { restoreInitialBrowserWindows: (options: unknown) => Promise<boolean> }
  run(['restoreInitialBrowserWindows'], {
    exports, startupDebug: () => {}, restoreUpdateRestartBrowserWindows: async () => false,
    readLastActiveSpace: () => 'space-a', resolveProfileId: () => 'profile-a',
    spaceForInitialBrowserWindow: () => ({ id: 'space-a', profileId: 'profile-a' }),
    spaceRegistry: { list: () => [] }, readTabSessionWindows: () => [],
    getSpaceSessionRouter: () => ({ additionalStartupRoots: () => [] }), reserveBrowserSessionRestore: () => {},
    createAndRegisterManagedWindow: () => assert.fail('The auth host already owns the default root'),
  })
  assert.equal(await exports.restoreInitialBrowserWindows({ seedGettingStartedTabs: false, alreadyRestored: { profileId: 'profile-a', sessionId: 'window-0' } }), false)
})
