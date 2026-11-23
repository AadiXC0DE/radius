import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  evaluateUpdatePolicy,
  parseReleaseKitDesktopUpdatePolicyResponse,
  releaseKitProduct,
} from '@sandbox-technologies/release-kit/desktop'
import { createReleaseKitElectronProductUpdates } from '@sandbox-technologies/release-kit/electron'
import { randomUUID } from 'node:crypto'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function readSource(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

function readWorkspaceSource(relativePath) {
  return readFileSync(resolve(repoRoot, '..', relativePath), 'utf8')
}

function createRadiusReleaseKitProduct() {
  return releaseKitProduct({
    key: 'radiusbrowser',
    appId: 'radiusbrowser',
    displayName: 'Radius Browser',
    productName: 'Radius',
    // Runtime cleanup addresses launchd by bundle ID, independently of the
    // fake filesystem paths. Never let a test address the installed Radius job.
    bundleId: `com.inspector.radius-update-test.${randomUUID()}`,
    channels: {
      stable: { public: true, requireConfirmation: true },
      nightly: { public: true },
      internal: { public: false },
    },
  })
}

function createFakeAutoUpdater() {
  const handlers = new Map()
  const calls = []
  const feeds = []
  const emit = (event, ...args) => {
    for (const handler of handlers.get(event) ?? []) handler(...args)
  }
  const updater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    autoRunAppAfterInstall: false,
    logger: null,
    downloadVersion: undefined,
    updateInfoVersion: undefined,
    squirrelDownloadedUpdate: null,
    setFeedURL(feed) {
      feeds.push(feed)
    },
    async checkForUpdates() {
      calls.push('check')
    },
    async getUpdateInfoAndProvider() {
      calls.push('get-info')
      return {
        info: {
          version: this.updateInfoVersion ?? this.downloadVersion,
          files: [],
        },
        provider: {
          resolveFiles() {
            return []
          },
        },
      }
    },
    async downloadUpdate() {
      calls.push('download')
      this.squirrelDownloadedUpdate = { version: this.downloadVersion }
      emit('download-progress', { percent: 100, transferred: 100, total: 100 })
      emit('update-downloaded', { version: this.downloadVersion })
    },
    quitAndInstall(isSilent, isForceRunAfter) {
      calls.push(`quit:${isSilent}:${isForceRunAfter}`)
    },
    on(event, handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler])
    },
  }
  return { updater, calls, feeds }
}

const wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms))

async function waitForCall(calls, expected, timeoutMs = 2_000) {
  const startedAt = Date.now()
  while (!calls.includes(expected)) {
    if (Date.now() - startedAt > timeoutMs) {
      assert.fail(`Timed out waiting for ${expected}; saw ${calls.join(', ')}`)
    }
    await wait(25)
  }
}

test('Radius Browser updater is initialized from the main process', () => {
  const source = readSource('src/main/index.ts')
  assert.match(source, /setupBrowserShellAutoUpdater\(\{/)
  assert.match(source, /beforeInstall: prepareUpdateRestartBrowserRestore/)
  assert.match(source, /cancelInstall: \(\) => \{\s*recordUpdateRestartReadiness\('cancelled'\)\s*clearUpdateRestartRestoreIntent\(\)/)
  assert.doesNotMatch(source, /loadStoredWorkOSTokens\(\)/)
})

test('preload exposes the update API without renderer-side policy decisions', () => {
  const source = readSource('src/preload/lib/browser-shell.ts')
  for (const method of ['getState', 'check', 'download', 'install', 'setChannel', 'onState']) {
    assert.match(source, new RegExp(`${method}:`))
  }
  assert.doesNotMatch(source, /evaluateUpdatePolicy/)
})

test('update controller uses policy before electron-updater downloads', () => {
  const source = readSource('src/main/lib/updates/update-controller.ts')
  const electronSdkSource = readWorkspaceSource('release-kit/packages/desktop-updates/src/electron.ts')
  assert.match(source, /createReleaseKitElectronProductUpdates/)
  assert.doesNotMatch(source, /createReleaseKitElectronUpdateController/)
  assert.doesNotMatch(source, /fetchPolicy/)
  assert.doesNotMatch(source, /buildReleaseKitDesktopUpdateRequest/)
  assert.doesNotMatch(source, /buildReleaseKitDesktopUpdateLifecycleEvent/)
  assert.doesNotMatch(source, /releaseKitPolicyHasDownloadableUpdate/)
  assert.doesNotMatch(source, /autoUpdater\.downloadUpdate\(\)/)
  assert.match(electronSdkSource, /client\.fetchPolicy\(request\)/)
  assert.match(electronSdkSource, /buildReleaseKitDesktopUpdateRequest/)
  assert.match(electronSdkSource, /buildReleaseKitDesktopUpdateLifecycleEvent/)
  assert.match(electronSdkSource, /releaseKitPolicyHasDownloadableUpdate/)
  assert.match(electronSdkSource, /createReleaseKitElectronUpdateRuntime/)
  assert.match(electronSdkSource, /createReleaseKitElectronProductUpdates/)
  assert.doesNotMatch(electronSdkSource, /createRadiusReleaseKitUpdates/)
  assert.match(electronSdkSource, /runtime\.checkForPolicyUpdate\(policy\)/)
  assert.match(electronSdkSource, /runtime\.downloadUpdate\(\)/)
  assert.match(electronSdkSource, /options\.autoUpdater\.autoDownload = false/)
  assert.match(electronSdkSource, /options\.autoUpdater\.downloadUpdate\(\)/)
  assert.match(electronSdkSource, /forced-update-required/)
})

test('packaged update wiring targets the live ReleaseKit policy service', () => {
  const buildMetadataSource = readSource('build/radius-build-metadata.ts')
  const updateControllerSource = readSource('src/main/lib/updates/update-controller.ts')
  const viteConfigSource = readSource('electron.vite.config.ts')

  assert.match(buildMetadataSource, /https:\/\/release-kit\.dev/)
  assert.match(buildMetadataSource, /readReleaseKitBuildMetadata/)
  assert.match(buildMetadataSource, /from ['"]@sandbox-technologies\/release-kit\/desktop['"]/)
  assert.doesNotMatch(buildMetadataSource, /from ['"]@inspector\/desktop-updates['"]/)
  assert.doesNotMatch(buildMetadataSource, /packages\/desktop-updates\/src\/index\.ts/)
  assert.match(viteConfigSource, /const bundledMainDeps = \[[\s\S]*?'@sandbox-technologies\/release-kit'/)
  // Sandboxed preload entries now inline all dependencies, including ReleaseKit.
  assert.match(viteConfigSource, /preload: \{[\s\S]*?isolatedEntries: true,[\s\S]*?externalizeDeps: false/)
  assert.doesNotMatch(buildMetadataSource, /releases\.radiusbrowser\.com/)
  assert.match(updateControllerSource, /createReleaseKitElectronProductUpdates/)
  assert.doesNotMatch(updateControllerSource, /createReleaseKitDesktopUpdateClient/)
  assert.doesNotMatch(updateControllerSource, /createReleaseKitElectronUpdateRuntime/)
  assert.doesNotMatch(updateControllerSource, /normalizeReleaseKitSelectableUpdateChannel/)
  assert.doesNotMatch(updateControllerSource, /APP_ID =/)
  assert.doesNotMatch(updateControllerSource, /APP_BUNDLE_ID =/)
  assert.doesNotMatch(updateControllerSource, /api\/desktop-updates\/policy/)
  assert.doesNotMatch(updateControllerSource, /api\/desktop-updates\/events/)
  assert.doesNotMatch(updateControllerSource, /autoUpdater\.channel\s*=\s*['"]x64['"]/)
})

test('Radius build metadata loads through the packaged ReleaseKit SDK export', () => {
  const packageMetadata = JSON.parse(readSource('package.json'))
  assert.match(packageMetadata.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)

  const result = spawnSync(resolve(repoRoot, 'node_modules/.bin/tsx'), [
    '-e',
    `
      async function main() {
        const { readRadiusBrowserBuildMetadata } = await import('./build/radius-build-metadata.ts')
        const metadata = readRadiusBrowserBuildMetadata({
          name: 'radiusbrowser',
          version: ${JSON.stringify(packageMetadata.version)},
          releaseKit: {
            lane: 'production',
            channel: 'stable'
          }
        }, { isPackaged: true })
        if (metadata.appId !== 'radiusbrowser') throw new Error('unexpected appId ' + metadata.appId)
        if (metadata.releaseKitUrl !== 'https://release-kit.dev') throw new Error('unexpected releaseKitUrl ' + metadata.releaseKitUrl)
        if (metadata.releaseChannel !== 'stable') throw new Error('unexpected releaseChannel ' + metadata.releaseChannel)
      }
      main().catch((error) => {
        console.error(error)
        process.exitCode = 1
      })
    `,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
  })

  assert.equal(result.status, 0, [result.stdout, result.stderr].filter(Boolean).join('\n'))
})

test('Radius 0.1.17 packaged updater path hands ReleaseKit policy feeds to electron-updater', async () => {
  const feedUrl = 'https://release-kit.dev/fixtures/radiusbrowser-0.1.18/latest-mac.yml'
  const policyRequests = []
  const updater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    autoRunAppAfterInstall: false,
    logger: null,
    feed: null,
    checks: 0,
    setFeedURL(feed) {
      this.feed = feed
    },
    async checkForUpdates() {
      this.checks += 1
      return {}
    },
    async downloadUpdate() {
      throw new Error('downloadUpdate should wait for an explicit user action')
    },
    quitAndInstall() {},
    on() {},
  }
  const product = createRadiusReleaseKitProduct()

  const updates = createReleaseKitElectronProductUpdates(product, {
    app: {
      isPackaged: true,
      getPath: () => tmpdir(),
    },
    autoUpdater: updater,
    state: {
      buildMetadata: {
        schemaVersion: 1,
        appId: 'radiusbrowser',
        releaseLane: 'production',
        releaseChannel: 'stable',
        releaseKitUrl: 'https://release-kit.dev',
        updateChecksEnabled: true,
      },
      currentVersion: () => '0.1.17',
      getInstallId: () => 'radius-test-install',
      platform: 'darwin',
      arch: 'arm64',
    },
    preferences: {
      getChannel: () => 'stable',
    },
    releaseKitClient: {
      async fetchPolicy(request) {
        policyRequests.push(request)
        return {
          status: 'optional-update',
          appId: 'radiusbrowser',
          currentVersion: request.currentVersion,
          version: '0.1.18',
          channel: 'stable',
          platform: 'darwin',
          arch: 'arm64',
          feedUrl,
          message: 'Update available.',
        }
      },
      async tryReportEvent() {
        return { ok: true }
      },
    },
    logger: {
      info() {},
      warn() {},
    },
    startupDelayMs: 60_000,
    checkIntervalMs: 60_000,
  })

  let result
  try {
    updates.start()
    result = await updates.checkManually({ showNativePrompt: false })
  } finally {
    updates.stop()
  }

  assert.equal(result.ok, true)
  assert.equal(policyRequests.length, 1)
  assert.equal(policyRequests[0].appId, 'radiusbrowser')
  assert.equal(policyRequests[0].currentVersion, '0.1.17')
  assert.deepEqual(updater.feed, {
    provider: 'generic',
    url: feedUrl,
    useMultipleRangeRequest: false,
  })
  assert.equal(updater.checks, 1)
  assert.equal(updater.autoDownload, false)
})

test('local Radius Electron update journey moves between independent stable and nightly lanes', async () => {
  const tmp = tmpdir()
  const product = createRadiusReleaseKitProduct()
  const appPolicy = {
    appId: 'radiusbrowser',
    defaultChannel: 'stable',
    allowPublicChannelOptIn: {
      stable: true,
      nightly: true,
    },
  }
  const stableFinalFeedUrl = 'https://local.release-kit.test/radiusbrowser/stable/0.1.25'
  const nightlyPrereleaseFeedUrl = 'https://local.release-kit.test/radiusbrowser/nightly/0.1.25-nightly.1'
  const nightlyPrerelease = {
    id: 'radiusbrowser:nightly:darwin:arm64:0.1.25-nightly.1',
    appId: 'radiusbrowser',
    version: '0.1.25-nightly.1',
    lane: 'nightly',
    channel: 'nightly',
    platform: 'darwin',
    arch: 'arm64',
    feedUrl: nightlyPrereleaseFeedUrl,
  }
  const stableFinal = {
    id: 'radiusbrowser:stable:darwin:arm64:0.1.25',
    appId: 'radiusbrowser',
    version: '0.1.25',
    lane: 'production',
    channel: 'stable',
    platform: 'darwin',
    arch: 'arm64',
    feedUrl: stableFinalFeedUrl,
  }
  const releases = [nightlyPrerelease]
  let installedVersion = '0.1.24'
  let installedLane = 'production'
  let installedChannel = 'stable'
  let preferredChannel = 'stable'
  const policyRequests = []

  const launch = () => {
    const fake = createFakeAutoUpdater()
    const updates = createReleaseKitElectronProductUpdates(product, {
      app: {
        isPackaged: true,
        getPath: () => tmp,
      },
      autoUpdater: fake.updater,
      state: {
        buildMetadata: {
          schemaVersion: 1,
          appId: 'radiusbrowser',
          releaseLane: installedLane,
          releaseChannel: installedChannel,
          releaseKitUrl: 'https://local.release-kit.test',
          updateChecksEnabled: true,
        },
        currentVersion: () => installedVersion,
        getInstallId: () => 'radius-local-update-journey',
        platform: 'darwin',
        arch: 'arm64',
      },
      preferences: {
        getChannel: () => preferredChannel,
        setChannel: (channel) => {
          preferredChannel = channel
        },
      },
      releaseKitClient: {
        async fetchPolicy(request) {
          policyRequests.push(request)
          return parseReleaseKitDesktopUpdatePolicyResponse(evaluateUpdatePolicy(request, {
            apps: { radiusbrowser: appPolicy },
            releases,
          }))
        },
        async tryReportEvent() {
          return { ok: true }
        },
      },
      logger: {
        info() {},
        warn() {},
      },
      startupDelayMs: 60_000,
      checkIntervalMs: 60_000,
    })
    updates.start()
    return { updates, ...fake }
  }

  const installAvailableUpdate = async (running, nextBuild) => {
    running.updater.downloadVersion = running.updates.getState().version
    assert.equal(running.updater.downloadVersion, nextBuild.version)
    await running.updates.download({ installAfterDownload: false })
    assert.equal(running.updates.getState().status, 'ready-to-install')
    assert.equal(running.updates.install().ok, true)
    assert.ok(running.calls.includes('download'))
    await waitForCall(running.calls, 'quit:false:true')
    running.updates.stop()
    installedVersion = nextBuild.version
    installedLane = nextBuild.lane
    installedChannel = nextBuild.channel
  }

  const stableApp = launch()
  try {
    const nightlyResult = await stableApp.updates.setChannel('nightly', { showNativePrompt: false })
    assert.equal(nightlyResult.ok, true)
    assert.equal(preferredChannel, 'nightly')
    assert.equal(nightlyResult.state.status, 'forced-update-required')
    assert.equal(nightlyResult.state.version, '0.1.25-nightly.1')
    assert.equal(nightlyResult.state.channel, 'nightly')
    assert.equal(nightlyResult.state.forced, true)
    assert.equal(nightlyResult.state.policy.channelSwitch, true)
    assert.equal(nightlyResult.state.policy.allowDowngrade, true)
    assert.equal(stableApp.updater.allowDowngrade, true)
    assert.deepEqual(stableApp.feeds.at(-1), {
      provider: 'generic',
      url: nightlyPrereleaseFeedUrl,
      channel: 'nightly',
      useMultipleRangeRequest: false,
    })
    assert.equal(policyRequests.at(-1).channel, 'nightly')
    assert.equal(policyRequests.at(-1).requestedChannel, 'nightly')
    await installAvailableUpdate(stableApp, {
      version: '0.1.25-nightly.1',
      lane: 'nightly',
      channel: 'nightly',
    })
  } finally {
    stableApp.updates.stop()
  }

  releases.push(stableFinal)

  const nightlyApp = launch()
  try {
    const nightlyCheck = await nightlyApp.updates.checkManually({ showNativePrompt: false })
    assert.equal(nightlyCheck.ok, true)
    assert.equal(nightlyCheck.state.status, 'no-update')
    assert.equal(nightlyCheck.state.version, '0.1.25-nightly.1')
    assert.equal(nightlyCheck.state.channel, 'nightly')
    assert.equal(nightlyApp.feeds.length, 0)
    assert.equal(policyRequests.at(-1).channel, 'nightly')
    assert.equal(policyRequests.at(-1).requestedChannel, 'nightly')
  } finally {
    nightlyApp.updates.stop()
  }

  const stableTargetApp = launch()
  try {
    const stableResult = await stableTargetApp.updates.setChannel('stable', { showNativePrompt: false })
    assert.equal(stableResult.ok, true)
    assert.equal(preferredChannel, 'stable')
    assert.equal(stableResult.state.status, 'update-available')
    assert.equal(stableResult.state.version, '0.1.25')
    assert.equal(stableResult.state.channel, 'stable')
    assert.deepEqual(stableTargetApp.feeds.at(-1), {
      provider: 'generic',
      url: stableFinalFeedUrl,
      useMultipleRangeRequest: false,
    })
    assert.equal(policyRequests.at(-1).channel, 'stable')
    assert.equal(policyRequests.at(-1).requestedChannel, 'stable')
    await installAvailableUpdate(stableTargetApp, {
      version: '0.1.25',
      lane: 'production',
      channel: 'stable',
    })
  } finally {
    stableTargetApp.updates.stop()
  }
})

test('same-version channel switch remains downloadable across independent lanes', async () => {
  const tmp = tmpdir()
  const product = createRadiusReleaseKitProduct()
  const nightlyFeedUrl = 'https://local.release-kit.test/radiusbrowser/nightly/0.1.30'
  const appPolicy = {
    appId: 'radiusbrowser',
    defaultChannel: 'stable',
    allowPublicChannelOptIn: {
      stable: true,
      nightly: true,
    },
  }
  const releases = [{
    id: 'radiusbrowser:nightly:darwin:arm64:0.1.30',
    appId: 'radiusbrowser',
    version: '0.1.30',
    lane: 'nightly',
    channel: 'nightly',
    platform: 'darwin',
    arch: 'arm64',
    feedUrl: nightlyFeedUrl,
  }]
  let preferredChannel = 'stable'
  const policyRequests = []
  const fake = createFakeAutoUpdater()
  fake.updater.updateInfoVersion = '0.1.30'

  const updates = createReleaseKitElectronProductUpdates(product, {
    app: {
      isPackaged: true,
      getPath: () => tmp,
    },
    autoUpdater: fake.updater,
    state: {
      buildMetadata: {
        schemaVersion: 1,
        appId: 'radiusbrowser',
        releaseLane: 'production',
        releaseChannel: 'stable',
        releaseKitUrl: 'https://local.release-kit.test',
        updateChecksEnabled: true,
      },
      currentVersion: () => '0.1.30',
      getInstallId: () => 'same-version-channel-switch',
      platform: 'darwin',
      arch: 'arm64',
    },
    preferences: {
      getChannel: () => preferredChannel,
      setChannel: (channel) => {
        preferredChannel = channel
      },
    },
    releaseKitClient: {
      async fetchPolicy(request) {
        policyRequests.push(request)
        return parseReleaseKitDesktopUpdatePolicyResponse(evaluateUpdatePolicy(request, {
          apps: { radiusbrowser: appPolicy },
          releases,
        }))
      },
      async tryReportEvent() {
        return { ok: true }
      },
    },
    logger: {
      info() {},
      warn() {},
    },
    startupDelayMs: 60_000,
    checkIntervalMs: 60_000,
  })

  try {
    updates.start()
    const result = await updates.setChannel('nightly', { showNativePrompt: false })
    assert.equal(result.ok, true)
    assert.equal(result.state.status, 'forced-update-required')
    assert.equal(result.state.version, '0.1.30')
    assert.equal(result.state.channel, 'nightly')
    assert.equal(result.state.canDownload, true)
    assert.equal(result.state.policy.channelSwitch, true)
    assert.equal(fake.updater.allowDowngrade, true)
    assert.deepEqual(fake.feeds.at(-1), {
      provider: 'generic',
      url: nightlyFeedUrl,
      channel: 'nightly',
      useMultipleRangeRequest: false,
    })
    assert.ok(fake.calls.includes('get-info'))
    assert.equal(fake.calls.includes('check'), false)

    fake.updater.downloadVersion = result.state.version
    await updates.download({ installAfterDownload: false })
    assert.equal(updates.getState().status, 'ready-to-install')
    assert.ok(fake.calls.includes('download'))
    assert.equal(policyRequests.at(-1).channel, 'nightly')
    assert.equal(policyRequests.at(-1).requestedChannel, 'nightly')
  } finally {
    updates.stop()
  }
})

test('available-update prompts are native so they stay above browser content', () => {
  const source = readSource('src/main/lib/updates/update-controller.ts')
  assert.match(source, /dialog\.showMessageBox/)
  assert.match(source, /Update and Restart/)
  assert.doesNotMatch(source, /Restart Now/)
  assert.doesNotMatch(source, /Update ready to install/)
})

test('background optional update prompts do not activate Radius over another app', () => {
  const source = readSource('src/main/lib/updates/update-controller.ts')
  assert.match(source, /function resolveNativeUpdatePromptPresentation/)
  assert.match(source, /allowVisibleFallback: options\.activateApp/)
  assert.match(source, /if \(!parent && !options\.activateApp\)/)
  assert.match(source, /function deferPassiveNativeUpdatePrompt/)
  assert.match(source, /app\.on\('browser-window-focus', flushPendingPassiveNativeUpdatePrompt\)/)
  assert.match(source, /activateApp: forced \|\| options\.manual === true/)
  assert.match(source, /deferPassiveNativeUpdatePrompt\(nextState, options\)/)
})

test('user-initiated updates install and relaunch after the download finishes', () => {
  const source = readSource('src/main/lib/updates/update-controller.ts')
  const mainSource = readSource('src/main/index.ts')
  const electronSdkSource = readWorkspaceSource('release-kit/packages/desktop-updates/src/electron.ts')
  assert.match(source, /downloadBrowserShellUpdate\(\{ installAfterDownload: true \}\)/)
  assert.match(source, /releaseKitUpdates\.download\(\{ installAfterDownload: false \}\)/)
  assert.match(source, /prepareBrowserShellUpdateInstall\(initial\.version\)/)
  assert.match(source, /installPreparedBrowserShellUpdate\(\)/)
  assert.match(source, /armRestartWindowCloseGuard/)
  assert.match(source, /type UpdateRestartWindowCloseGuardArm = \(\) => UpdateRestartWindowCloseGuardDisarm/)
  assert.match(source, /shouldDisarmUpdateRestartWindowCloseGuard\(next: BrowserShellUpdateState\): boolean/)
  assert.match(source, /disarmUpdateRestartWindowCloseGuard\?\.\(\)/)
  assert.match(source, /disarmUpdateRestartWindowCloseGuardIfArmed\(\)/)
  assert.match(source, /!result\.ok \|\| shouldDisarmUpdateRestartWindowCloseGuard\(result\.state\)/)
  assert.match(mainSource, /writeUpdateRestartRestoreIntent/)
  assert.match(mainSource, /TAB_SESSION_FLUSH_REQUEST_EVENT/)
  assert.match(mainSource, /browserTabSessionWindow: \{/)
  assert.match(mainSource, /tabs: restoredWindow\.tabs/)
  assert.match(mainSource, /const snapshot = readTabSessionSnapshot\(profileId, tabSessionWindowId\)/)
  assert.match(mainSource, /return \{ profileId, tabSessionWindowId, snapshot \}/)
  assert.match(mainSource, /let updateRestartWindowCloseGuarded = false/)
  assert.match(mainSource, /!appQuitRequested && !updateRestartWindowCloseGuarded && !retainSessionOnClose\(\) && details\.tabSessionWindowId/)
  assert.match(mainSource, /armRestartWindowCloseGuard: armUpdateRestartWindowCloseGuard/)
  // Radius empties its windows itself before the updater is asked to quit: a
  // Space host defers its close, which Electron's own close pass reads as a veto
  // and answers by dropping the relaunch.
  assert.match(mainSource, /closeWindowsBeforeInstall: \(\) => updateRestartWindowClose\.closeAll\(\)/)
  assert.match(source, /closeWindowsBeforeInstall: \(\) => closeWindowsBeforeBrowserShellUpdateInstall\?\.\(\) \?\? true/)
  assert.match(electronSdkSource, /options\.closeWindowsBeforeInstall\?\.\(\)/)
  assert.ok(electronSdkSource.indexOf('options.closeWindowsBeforeInstall?.()')
    < electronSdkSource.indexOf('await runtime.installDownloadedUpdate()'), 'windows close before the updater is asked')
  const allClosed = mainSource.slice(mainSource.indexOf("app.on('window-all-closed'"))
  assert.ok(allClosed.indexOf('updateRestartWindowClose.allClosed()') > 0
    && allClosed.indexOf('updateRestartWindowClose.allClosed()') < allClosed.indexOf('app.quit()'),
  'the last window of an update restart must not start an ordinary quit')
  assert.ok(allClosed.indexOf('updateRestartWindowClose.allClosed()') < allClosed.indexOf('startupNativeNuxInProgress && !appQuitRequested'),
    'onboarding must not hold an accepted update restart with no windows')
  const disarm = mainSource.slice(mainSource.indexOf('function armUpdateRestartWindowCloseGuard()'),
    mainSource.indexOf('function restoreRecentlyClosedWindowEntry('))
  assert.match(disarm, /if \(generation !== updateRestartCloseGeneration\) return/)
  assert.match(disarm, /updateRestartWindowCloseGuarded = false[\s\S]*appQuitPresentation\.cancel\(\)[\s\S]*updateRestartWindowClose\.cancelled\(\)/)
  assert.match(electronSdkSource, /installAfterDownload = true/)
  assert.match(electronSdkSource, /runtime\.installDownloadedUpdate\(\)/)
  assert.match(electronSdkSource, /options\.autoUpdater\.autoRunAppAfterInstall = true/)
  assert.match(electronSdkSource, /options\.autoUpdater\.quitAndInstall\(false, true\)/)
  assert.match(source, /installBrowserShellUpdate\(\)/)
})

test('update restart restore intent stores tab snapshots instead of only window ids', () => {
  const restoreIntentSource = readSource('src/main/features/tabs/update-restart-restore.ts')
  assert.match(restoreIntentSource, /snapshot: BrowserShellTabSessionSnapshot/)
  assert.match(restoreIntentSource, /normalizeBrowserShellTabSessionSnapshot\(entryRecord\.snapshot\)/)
  assert.match(restoreIntentSource, /return \{ profileId, tabSessionWindowId, snapshot \}/)
})

test('mac update recovery clears stale Squirrel and updater caches', () => {
  const source = readSource('src/main/lib/updates/update-controller.ts')
  const electronSdkSource = readWorkspaceSource('release-kit/packages/desktop-updates/src/electron.ts')
  assert.doesNotMatch(source, /clearAfterRecoverableUpdaterError/)
  assert.doesNotMatch(source, /clearInvalidShipItState/)
  assert.match(electronSdkSource, /runtime\.clearAfterRecoverableUpdaterError/)
  assert.match(electronSdkSource, /runtime\.clearInvalidShipItState\(\)/)
  assert.match(electronSdkSource, /options\.autoUpdater\.autoInstallOnAppQuit = process\.platform === 'darwin'/)
  assert.match(electronSdkSource, /SQRLCodeSignatureErrorDomain/)
  assert.match(electronSdkSource, /SQRLShipItRequestErrorDomain/)
  assert.match(electronSdkSource, /clearShipItCache/)
  assert.match(electronSdkSource, /clearDownloadedUpdateCache/)
  assert.match(electronSdkSource, /clearInvalidShipItState\(\{ clearDownloadedUpdate: true \}\)/)
  assert.doesNotMatch(source, /APP_BUNDLE_ID = 'com\.inspector\.radiusbrowser'/)
  assert.doesNotMatch(source, /APP_ID = 'radiusbrowser'/)
  assert.doesNotMatch(electronSdkSource, /radiusbrowser/)
  assert.match(electronSdkSource, /\$\{options\.appBundleId\}\.ShipIt/)
  assert.match(electronSdkSource, /@\$\{options\.appId\}-updater/)
  assert.match(electronSdkSource, /\$\{options\.appId\}-updater/)
  assert.match(electronSdkSource, /missing ShipIt state/)
  assert.match(electronSdkSource, /fs\.access\(cachePath\)/)
})

test('renderer does not render update overlays above the native contentview', () => {
  const source = readSource('src/renderer/app/App.tsx')
  assert.doesNotMatch(source, /BrowserShellUpdateGate/)
  assert.doesNotMatch(source, /browser-update-gate/)
})

test('release builds choose the matching Radius app icon', () => {
  const builderConfig = readSource('electron-builder.yml')
  const managedBuilds = readWorkspaceSource('release-kit/src/lib/managed-builds.ts')
  const releaseKitBuilder = readWorkspaceSource('release-kit/packages/cli/src/builder/cli.mjs')
  const repoBuildRecipe = readSource('.release-kit/config.yml')
  const notarizeScript = readSource('scripts/notarize-macos-dmgs.mjs')
  const verifyScript = readSource('scripts/verify-macos-update-artifacts.mjs')
  const buildMacScript = readSource('scripts/build-mac.sh')
  const macEntitlements = readSource('resources/build/entitlements.mac.plist')
  const mainSource = readSource('src/main/index.ts')
  const devDockIconSource = readSource('src/main/lib/dev-dock-icon.ts')
  const devDockIconStart = mainSource.indexOf('function setDevelopmentDockIcon')
  const devDockIconEnd = mainSource.indexOf('// Agent-harness seed hook', devDockIconStart)
  assert.notEqual(devDockIconStart, -1)
  assert.notEqual(devDockIconEnd, -1)
  const devDockIconBlock = mainSource.slice(devDockIconStart, devDockIconEnd)

  assert.match(builderConfig, /icon: resources\/build\/icons\/radius-prod\.icns/)
  assert.match(builderConfig, /extraResources:[\s\S]*from: resources\/build\/icons[\s\S]*to: icons[\s\S]*radius-prod\.png/)
  assert.match(builderConfig, /dmg:[\s\S]*sign: true/)
  assert.match(builderConfig, /dmg:[\s\S]*writeUpdateInfo: false/)
  assert.match(builderConfig, /ElectronTeamID: "B4BHNQSDZ5"/)
  assert.doesNotMatch(macEntitlements, /keychain-access-groups/)
  assert.doesNotMatch(macEntitlements, /com\.inspector\.radiusbrowser\.webauthn/)
  assert.match(macEntitlements, /com\.apple\.security\.device\.camera/)
  assert.match(macEntitlements, /com\.apple\.security\.device\.audio-input/)
  assert.match(mainSource, /MAIN_VITE_ENABLE_TOUCH_ID_WEBAUTHN/)
  assert.match(mainSource, /RADIUS_ENABLE_TOUCH_ID_WEBAUTHN/)
  assert.match(mainSource, /CV_WEBAUTHN_PASSKEYS/)
  assert.match(mainSource, /if \(!isRadiusTouchIdWebAuthnEnabled\(\)\) return/)
  assert.doesNotMatch(builderConfig, /icon: resources\/build\/icons\/radius-dev\.icns/)
  assert.match(repoBuildRecipe, /root: radius/)
  assert.match(repoBuildRecipe, /\. scripts\/prepare-release-env\.sh/)
  assert.match(repoBuildRecipe, /cp \.\.\/\.npmrc \.\.\/\.npmrc\.local/)
  assert.match(repoBuildRecipe, /NPM_CONFIG_USERCONFIG=\.\.\/\.npmrc\.local pnpm install --frozen-lockfile --os=darwin --cpu=arm64 --cpu=x64/)
  assert.match(repoBuildRecipe, /RADIUS_CLI_STAGE_SOURCE=workspace pnpm run build/)
  assert.doesNotMatch(repoBuildRecipe, /RADIUS_CLI_STAGE_SOURCE=npm/)
  assert.match(repoBuildRecipe, /electron-builder --mac --"\$\{RELEASE_KIT_MATRIX_ARCH\}"/)
  assert.match(repoBuildRecipe, /pnpm verify:packaged-runtime "\$APP_OUT_DIR" --arch "\$\{RELEASE_KIT_MATRIX_ARCH\}"/)
  assert.match(repoBuildRecipe, /MAIN_VITE_WORKOS_CLIENT_ID/)
  assert.match(repoBuildRecipe, /MAIN_VITE_INSPECTOR_API_BASE_URL/)
  assert.doesNotMatch(managedBuilds, /electron-builder --mac/)
  assert.doesNotMatch(managedBuilds, /prepare-release-env/)
  assert.doesNotMatch(managedBuilds, /MAIN_VITE_WORKOS_CLIENT_ID: "client_/)
  assert.doesNotMatch(managedBuilds, /MAIN_VITE_INSPECTOR_API_BASE_URL: "https:\/\//)
  assert.doesNotMatch(managedBuilds, /notarize-macos-dmgs\.mjs/)
  assert.match(repoBuildRecipe, /verify-packaged-icons\.mjs/)
  assert.doesNotMatch(repoBuildRecipe, /verify-macos-update-artifacts/)
  assert.match(releaseKitBuilder, /verifyMacosUpdateArtifacts/)
  assert.match(notarizeScript, /release-kit\/packages\/cli\/src\/builder\/cli\.mjs/)
  assert.match(verifyScript, /release-kit\/packages\/cli\/src\/builder\/cli\.mjs/)
  assert.match(buildMacScript, /release-kit\/packages\/cli\/bin\/release-kit-builder\.mjs/)
  assert.match(buildMacScript, /source \.\/scripts\/prepare-release-env\.sh/)
  assert.match(buildMacScript, /verify-packaged-runtime\.mjs/)
  assert.match(buildMacScript, /verify-macos-update-artifacts/)
  assert.match(buildMacScript, /notarize-macos-dmgs/)
  assert.match(buildMacScript, /--bundle-id com\.inspector\.radiusbrowser/)
  assert.match(buildMacScript, /--product-name Radius/)
  assert.match(mainSource, /createDevelopmentDockIconPath/)
  assert.doesNotMatch(mainSource, /createDevelopmentDockIconFramePaths/)
  assert.doesNotMatch(devDockIconBlock, /browser-window-focus/)
  assert.doesNotMatch(devDockIconBlock, /browser-window-blur/)
  assert.doesNotMatch(devDockIconBlock, /setInterval/)
  assert.doesNotMatch(devDockIconBlock, /clearInterval/)
  assert.doesNotMatch(devDockIconBlock, /DEVELOPMENT_DOCK_ICON_FRAME_INTERVAL_MS/)
  assert.match(devDockIconSource, /radius-prod\.png/)
  assert.doesNotMatch(devDockIconSource, /radius-dev-template\.svg/)
  assert.match(devDockIconBlock, /app\.dock\.setIcon/)
})

test('production Radius icon assets use the brand app icon artwork', () => {
  const radiusProductionPng = readFileSync(resolve(repoRoot, 'resources/build/icons/radius-prod.png'))
  const brandAppIconPng = readFileSync(resolve(repoRoot, '../packages/brand/src/assets/icons/app-icon.png'))
  const radiusProductionIcns = readFileSync(resolve(repoRoot, 'resources/build/icons/radius-prod.icns'))

  assert.deepEqual(radiusProductionPng, brandAppIconPng)
  assert.ok(radiusProductionIcns.length > 0)
})

test('development Radius icon assets exactly match packaged production artwork', () => {
  const productionPng = readFileSync(resolve(repoRoot, 'resources/build/icons/radius-prod.png'))
  const developmentPng = readFileSync(resolve(repoRoot, 'resources/build/icons/radius-dev.png'))
  const productionIcns = readFileSync(resolve(repoRoot, 'resources/build/icons/radius-prod.icns'))
  const developmentIcns = readFileSync(resolve(repoRoot, 'resources/build/icons/radius-dev.icns'))

  assert.deepEqual(developmentPng, productionPng)
  assert.deepEqual(developmentIcns, productionIcns)
})
