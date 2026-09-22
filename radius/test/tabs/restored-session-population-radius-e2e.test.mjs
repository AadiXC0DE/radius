/* global console, performance, process, setTimeout, URL, window */

// Route 1 (restored-model-population) repro + regression guard: a restored
// launch must expose every persisted tab through the native TabStripModel
// before Radius adopts handles. Regression under investigation: 10 persisted
// tabs surfaced as 1 native tab (`expected: 10, actual: 1`).

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Buffer } from 'node:buffer'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'
import { isRadiusHostTarget } from '../lib/radius-host-target.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const radiusRoot = join(repoRoot, 'radius')
const APP_READY_TIMEOUT_MS = 180_000
const COMMAND_TIMEOUT_MS = 120_000
const TARGET_TAB_COUNT = 10
const PERSIST_STABLE_POLLS = 4
const PERSIST_TIMEOUT_MS = 60_000

function sleep(ms) {
  return new Promise((resolveSleep) => globalThis.setTimeout(resolveSleep, ms))
}

async function removeTempDir(path) {
  await rm(path, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  })
}

function parseMakeEnvOutput(output) {
  const result = new Map()
  for (const line of output.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (match) result.set(match[1], match[2])
  }
  return result
}

function discoverElectronPath() {
  const envPath = process.env.RADIUS_ELECTRON_EXEC_PATH
    || process.env.LOCAL_ELECTRON_EXEC_PATH
    || process.env.ELECTRON_EXEC_PATH
  if (envPath) return resolve(envPath)

  const make = spawnSync('make', ['radius-electron-env'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (make.status === 0) {
    const parsed = parseMakeEnvOutput(make.stdout)
    const localPath = parsed.get('LOCAL_ELECTRON_EXEC_PATH')
    if (localPath) return localPath
  }

  throw new Error(`Unable to discover local Electron path:\n${make.stderr || make.stdout}`)
}

async function fetchJson(url) {
  const response = await globalThis.fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return await response.json()
}

async function waitForTarget(cdpPort, predicate, timeoutMs, label = 'target') {
  const startedAt = Date.now()
  let lastTargets = []
  while (Date.now() - startedAt < timeoutMs) {
    try {
      lastTargets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`)
      const target = lastTargets.find(predicate)
      if (target?.webSocketDebuggerUrl) return target
    } catch {
      // CDP may still be booting.
    }
    await sleep(500)
  }
  throw new Error(`Timed out waiting for ${label}. Saw: ${lastTargets.map((target) => target.url).join(', ')}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.nextId = 1
    this.pending = new Map()
    this.opened = new Promise((resolveOpened, rejectOpened) => {
      this.ws = new WebSocket(wsUrl)
      this.ws.once('open', resolveOpened)
      this.ws.once('error', rejectOpened)
      this.ws.on('message', (data) => this.handleMessage(data))
    })
  }

  handleMessage(data) {
    let message
    try {
      message = JSON.parse(String(data))
    } catch {
      return
    }
    if (!message.id) return
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    if (message.error) {
      pending.reject(new Error(message.error.message || JSON.stringify(message.error)))
    } else {
      pending.resolve(message.result ?? {})
    }
  }

  async send(method, params = {}) {
    await this.opened
    const id = this.nextId
    this.nextId += 1
    return await new Promise((resolveSend, rejectSend) => {
      const timer = globalThis.setTimeout(() => {
        this.pending.delete(id)
        rejectSend(new Error(`CDP command timed out: ${method}`))
      }, COMMAND_TIMEOUT_MS)
      this.pending.set(id, {
        resolve: (value) => {
          globalThis.clearTimeout(timer)
          resolveSend(value)
        },
        reject: (error) => {
          globalThis.clearTimeout(timer)
          rejectSend(error)
        },
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression, options = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: options.awaitPromise === true,
      returnByValue: true,
      userGesture: true,
    })
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description
          || result.exceptionDetails.exception?.value
          || result.exceptionDetails.text
          || JSON.stringify(result.exceptionDetails),
      )
    }
    return result.result?.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // Best effort.
    }
  }
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function fakeWorkOSAccessToken(sessionId) {
  return [
    base64UrlJson({ alg: 'none', typ: 'JWT' }),
    base64UrlJson({
      exp: Math.floor(Date.now() / 1000) + 60 * 60,
      sid: sessionId,
    }),
    'signature',
  ].join('.')
}

async function seedAuthenticatedRadiusProfile(userDataDir, label) {
  const now = Date.now()
  const sessionId = `sess_${label}`
  await writeFile(
    join(userDataDir, 'native-nux-startup-state.json'),
    JSON.stringify({
      version: 1,
      startedAtMs: now - 10_000,
      completedAtMs: now - 9_000,
    }),
    'utf8',
  )
  await writeFile(
    join(userDataDir, 'workos-auth-session.json'),
    JSON.stringify({
      session: {
        accessToken: fakeWorkOSAccessToken(sessionId),
        refreshToken: `refresh_${label}`,
        user: {
          id: `user_${label}`,
          email: `${label}@example.test`,
          firstName: 'Radius',
          lastName: 'E2E',
        },
        sessionId,
        expiresAt: now + 60 * 60 * 1000,
      },
      pkce: null,
    }),
    'utf8',
  )
}

async function seedLegacyTabSession(userDataDir, targetCount) {
  const filePath = join(userDataDir, 'tab-sessions', 'default.json')
  await mkdir(dirname(filePath), { recursive: true })
  const tabs = Array.from({ length: targetCount }, (_, index) => ({
    id: `legacy-tab-${index + 1}`,
    url: `about:blank?legacy-migration-${index + 1}`,
    ...(index === 0 ? { pinned: true } : {}),
  }))
  await writeFile(filePath, `${JSON.stringify({
    version: 3,
    windows: [{
      id: 'legacy-window-1',
      updatedAt: Date.now(),
      tabs,
      groups: [],
      activeTabId: tabs.at(-1)?.id ?? null,
    }],
    lastActiveWindowId: 'legacy-window-1',
  })}\n`, 'utf8')
  return filePath
}

async function seedNativeFrozenBlankChatSession(userDataDir) {
  const filePath = join(userDataDir, 'Partitions', 'profile-default', 'BrowserTabSession.json')
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify({
    version: 1,
    windows: [{
      id: 'window-native-frozen-chat',
      updatedAt: Date.now(),
      tabs: [{
        url: 'radius://chat/',
        title: 'Chat',
        frozen: true,
      }],
      groups: [],
      activeTabIndex: 0,
    }],
    lastActiveWindowId: 'window-native-frozen-chat',
  })}\n`, 'utf8')
  return filePath
}

async function seedVirtualDisplayInitialSession(userDataDir, initialUrl = 'about:blank?virtual-display-seed') {
  const x = Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X)
  const y = Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y)
  const displayWidth = Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH)
  const displayHeight = Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_HEIGHT)
  const hasVirtualDisplayBounds = [x, y, displayWidth, displayHeight].every(Number.isFinite)
  const windowState = hasVirtualDisplayBounds
    ? {
        bounds: {
          x: x + 40,
          y: y + 40,
          width: Math.min(1440, Math.max(900, displayWidth - 80)),
          height: Math.min(940, Math.max(700, displayHeight - 80)),
        },
      }
    : undefined
  const filePath = join(userDataDir, 'Partitions', 'profile-default', 'BrowserTabSession.json')
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify({
    version: 3,
    windows: [{
      id: 'virtual-display-seed-window',
      updatedAt: Date.now(),
      tabs: [{
        id: 'virtual-display-seed-tab',
        url: initialUrl,
        title: 'Virtual display seed',
        restoreDisposition: 'immediate',
      }],
      groups: [],
      activeTabId: 'virtual-display-seed-tab',
      ...(windowState ? { window: windowState } : {}),
    }],
    lastActiveWindowId: 'virtual-display-seed-window',
  })}\n`, 'utf8')
  return filePath
}

function discoverPnpmCommand() {
  const candidates = [
    process.env.PNPM,
    '/opt/homebrew/bin/pnpm',
    'pnpm',
  ].filter(Boolean)
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (probe.status === 0) return candidate
  }
  return 'pnpm'
}

function launchRadius({ electronPath, userDataDir, cdpPort, vitePort }) {
  const electronArgs = [
    `--remote-debugging-port=${cdpPort}`,
    '--use-mock-keychain',
    '--disable-features=CalculateNativeWinOcclusion',
  ]
  const env = {
    ...process.env,
    BROWSER_SHELL_USER_DATA_DIR: userDataDir,
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1',
    BSHELL_TEST_BRIDGE: '1',
    ...(electronPath
      ? {
          RADIUS_ELECTRON_EXEC_PATH: electronPath,
          // `pnpm exec electron-vite dev` bypasses the package `dev` script,
          // which normally resolves and exports this exact binary path.
          ELECTRON_EXEC_PATH: electronPath,
        }
      : {}),
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify(electronArgs),
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    RADIUS_AUTH_BYPASS: process.env.RADIUS_AUTH_BYPASS || '1',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_restored_session',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    INSPECTOR_ANTHROPIC_BASE_URL: 'http://localhost:3090/api/anthropic/v1',
    INSPECTOR_CEREBRAS_BASE_URL: 'http://localhost:3090/api/cerebras/v1',
    npm_config_confirm_modules_purge: 'false',
    npm_config_minimum_release_age: '0',
    npm_config_minimumReleaseAge: '0',
    PNPM_CONFIG_CONFIRM_MODULES_PURGE: 'false',
    PNPM_CONFIG_MINIMUM_RELEASE_AGE: '0',
    PNPM_CONFIG_MINIMUMRELEASEAGE: '0',
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  const packagedAppExecPath = process.env.RADIUS_PACKAGED_APP_EXEC_PATH
  const prebuiltAppDir = process.env.RADIUS_PREBUILT_APP_DIR
  if (prebuiltAppDir && (!electronPath || !existsSync(join(prebuiltAppDir, 'out/main/main.js')))) {
    throw new Error('Prebuilt Radius testing requires an explicit Electron executable and built main entry')
  }
  const devArgs = process.env.RADIUS_RESTORE_E2E_SKIP_PREDEV === '1'
    ? ['exec', 'electron-vite', 'dev', '--', ...electronArgs]
    : ['dev']
  const child = packagedAppExecPath
    ? spawn(resolve(packagedAppExecPath), electronArgs, {
        cwd: dirname(resolve(packagedAppExecPath)),
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : prebuiltAppDir
      ? spawn(electronPath, [resolve(prebuiltAppDir), ...electronArgs], {
          cwd: resolve(prebuiltAppDir), env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn(discoverPnpmCommand(), devArgs, {
        cwd: radiusRoot,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  return {
    child,
    output: () => ({ stdout, stderr }),
  }
}

async function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true
  return await new Promise((resolveExit) => {
    const timer = globalThis.setTimeout(() => {
      child.off('exit', onExit)
      resolveExit(false)
    }, timeoutMs)
    const onExit = () => {
      globalThis.clearTimeout(timer)
      resolveExit(true)
    }
    child.once('exit', onExit)
  })
}

function descendantProcessGroupIds(rootPid) {
  const ps = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid='], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  if (ps.status !== 0) return []

  const childrenByParent = new Map()
  const processGroupByPid = new Map()
  for (const line of ps.stdout.split(/\r?\n/)) {
    const [pidText, parentPidText, processGroupText] = line.trim().split(/\s+/)
    const pid = Number(pidText)
    const parentPid = Number(parentPidText)
    const processGroupId = Number(processGroupText)
    if (!Number.isInteger(pid) || !Number.isInteger(parentPid) || !Number.isInteger(processGroupId)) continue
    processGroupByPid.set(pid, processGroupId)
    const children = childrenByParent.get(parentPid) ?? []
    children.push(pid)
    childrenByParent.set(parentPid, children)
  }

  const descendants = []
  const pending = [...(childrenByParent.get(rootPid) ?? [])]
  while (pending.length > 0) {
    const pid = pending.pop()
    descendants.push(pid)
    pending.push(...(childrenByParent.get(pid) ?? []))
  }
  return [...new Set(
    descendants
      .map((pid) => processGroupByPid.get(pid))
      .filter((processGroupId) => Number.isInteger(processGroupId) && processGroupId > 0),
  )]
}

function signalProcessGroup(processGroupId, signal) {
  try {
    process.kill(-processGroupId, signal)
  } catch {
    // Already gone.
  }
}

async function stopRadius(app, options = {}) {
  if (!app?.child?.pid) return
  const force = options.force === true
  const signal = force ? 'SIGKILL' : 'SIGTERM'
  // electron-vite can put Electron in a new process group beneath pnpm. Signal
  // those descendant groups directly before pnpm exits and reparents them;
  // otherwise they retain the captured stdout/stderr pipes and Node's test
  // runner never finishes after every scenario has passed.
  //
  // A graceful stop sends SIGTERM so Electron runs its quit path (which
  // flushes renderer localStorage: the chat host's conversations are batched
  // by Chromium for seconds and a SIGKILL drops them). Only `force` (crash
  // scenarios) and the fallback below hard-kill the app.
  const descendantGroups = descendantProcessGroupIds(app.child.pid)
    .filter((processGroupId) => processGroupId !== app.child.pid)
  for (const processGroupId of descendantGroups) signalProcessGroup(processGroupId, signal)
  try {
    process.kill(-app.child.pid, signal)
  } catch {
    try {
      app.child.kill(signal)
    } catch {
      // Already gone.
    }
  }
  if (!(await waitForChildExit(app.child, force ? 10_000 : 8_000))) {
    for (const processGroupId of descendantGroups) signalProcessGroup(processGroupId, 'SIGKILL')
    try {
      process.kill(-app.child.pid, 'SIGKILL')
    } catch {
      try {
        app.child.kill('SIGKILL')
      } catch {
        // Already gone.
      }
    }
    await waitForChildExit(app.child, 10_000)
  }
  app.child.stdout?.destroy()
  app.child.stderr?.destroy()
  app.child.unref()
}

async function waitForCurrentWindowBridge(hostClient) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < APP_READY_TIMEOUT_MS) {
    const ready = await hostClient.evaluate(`Boolean(
      window.__browserShellBenchmark &&
      window.webContents?.onCurrentWindowChanged &&
      window.webContents?.getCurrentWindowSnapshot &&
      window.webContents?.applyTabTransaction
    )`)
    if (ready) return
    await sleep(250)
  }
  throw new Error('Radius current-window bridge did not become ready')
}

async function connectToHostWindow(cdpPort, vitePort) {
  const hostTarget = await waitForTarget(
    cdpPort,
    (target) => isRadiusHostTarget(target, { vitePort, prebuiltAppDir: process.env.RADIUS_PREBUILT_APP_DIR }),
    APP_READY_TIMEOUT_MS,
    'Radius host target',
  )
  const hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
  await waitForCurrentWindowBridge(hostClient)
  return hostClient
}

function snapshotSummaryScript() {
  return `(${() => {
    const snapshot = window.webContents.getCurrentWindowSnapshot()
    const primaryProcesses = snapshot.handles.map((handle) => (
      handle.getBrowserSurfaceDiagnostics().primaryMainFrameProcess
    ))
    const readyRendererProcessIds = new Set(primaryProcesses
      .filter((process) => process.ready === true && process.osProcessId > 0)
      .map((process) => process.osProcessId))
    const flattenLayout = (node) => node.kind === 'leaf'
      ? [node]
      : node.children.flatMap(flattenLayout)
    const layoutShape = {
      activeSlotId: snapshot.layout.activeSlotId,
      focusedCellId: snapshot.layout.focusedCellId,
      slots: snapshot.layout.slots.map((slot) => ({
        id: slot.id,
        kind: slot.root.kind,
        axis: slot.root.kind === 'split' ? slot.root.axis : null,
        sizes: slot.root.kind === 'split' ? (slot.root.sizes ?? null) : null,
        leafIndexes: flattenLayout(slot.root).map((leaf) => snapshot.ids.indexOf(leaf.tabId)),
      })),
    }
    const histories = snapshot.handles.map((handle) => ({
      id: handle.id,
      activeIndex: handle.navigationHistory.getActiveIndex(),
      entries: handle.navigationHistory.getAllEntries().map((entry) => entry.url),
    }))
    return {
      ids: [...snapshot.ids],
      revision: snapshot.revision,
      urls: snapshot.states.map((state) => state.url ?? null),
      metadata: snapshot.states.map((state) => state.metadata ?? null),
      favicons: snapshot.states.map((state) => Array.isArray(state.favicons) ? [...state.favicons] : []),
      pinnedCount: snapshot.states.filter((state) => state.pinned === true).length,
      pinnedFaviconCount: snapshot.states.filter((state) => (
        state.pinned === true && Array.isArray(state.favicons) && state.favicons.length > 0
      )).length,
      renderedPinnedFaviconCount: globalThis.document.querySelectorAll(
        '.tabs-sidebar__pinned-tab .tabs-sidebar__favicon[data-has-image="true"] img, '
        + '.horizontal-pinned-tab .horizontal-pinned-tab__favicon img',
      ).length,
      groupedCount: snapshot.states.filter((state) => typeof state.groupId === 'number' && state.groupId > 0).length,
      groupShapes: snapshot.groups.map((group) => {
        const groupId = Number(group.groupId ?? group.id)
        return {
          title: group.title ?? '',
          color: group.color ?? '',
          collapsed: group.collapsed === true,
          kind: group.metadata?.radius?.group?.kind ?? null,
          placement: group.metadata?.electronPersistentTabGroupPlacement ?? null,
          pinned: group.metadata?.radius?.group?.pinned === true,
          projectId: group.metadata?.radius?.group?.projectId ?? null,
          memberIndexes: snapshot.states
            .map((state, index) => state.groupId === groupId ? index : -1)
            .filter((index) => index >= 0),
        }
      }),
      openerCount: snapshot.states.filter((state) => typeof state.openerTabId === 'number' && state.openerTabId > 0).length,
      readyTabCount: primaryProcesses.filter((process) => process.ready === true).length,
      readyRendererProcessCount: readyRendererProcessIds.size,
      readyTabIndexes: primaryProcesses
        .map((process, index) => process.ready === true ? index : -1)
        .filter((index) => index >= 0),
      histories,
      layoutShape,
      activeIndex: snapshot.ids.indexOf(snapshot.activeTabId),
      validation: snapshot.validation,
    }
  }})()`
}

function progressiveRestoredTabActivationScript(maxActivations) {
  return `(${async (activationLimit) => {
    const ns = window.webContents
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
    const processFor = (handle) => (
      handle.getBrowserSurfaceDiagnostics().primaryMainFrameProcess
    )
    const initial = ns.getCurrentWindowSnapshot()
    const baselineReadyTabCount = initial.handles.filter((handle) => processFor(handle).ready === true).length
    const baselineReadyRendererProcessCount = new Set(initial.handles
      .map(processFor)
      .filter((process) => process.ready === true && process.osProcessId > 0)
      .map((process) => process.osProcessId)).size
    const candidateIndexes = initial.handles
      .map((handle, index) => processFor(handle).ready === true ? -1 : index)
      .filter((index) => index >= 0)
    const samples = []

    for (const index of candidateIndexes) {
      if (samples.length >= activationLimit) break
      const before = ns.getCurrentWindowSnapshot()
      const handle = before.handles[index]
      if (!handle || processFor(handle).ready === true) continue
      const startedAt = performance.now()
      ns.applyTabTransaction({
        label: `restored-session-population-e2e.progressive-activation-${index}`,
        operations: [{ type: 'activateTab', tab: handle.id }],
      })
      for (let poll = 0; poll < 400; poll += 1) {
        if (processFor(handle).ready === true) break
        await sleep(10)
      }
      const processReadyMs = performance.now() - startedAt
      let current = ns.getCurrentWindowSnapshot()
      for (let poll = 0; poll < 800; poll += 1) {
        current = ns.getCurrentWindowSnapshot()
        const state = current.states[index]
        if (state?.ready === true && state.loading !== true) break
        await sleep(10)
      }
      const settledMs = performance.now() - startedAt
      const processes = current.handles.map(processFor)
      const rendererProcessIds = new Set(processes
        .filter((process) => process.ready === true && process.osProcessId > 0)
        .map((process) => process.osProcessId))
      const state = current.states[index]
      samples.push({
        sequence: samples.length + 1,
        index,
        surface: String(state?.url ?? '').startsWith('radius://chat/') ? 'chat' : 'web',
        selected: current.activeTabId === handle.id,
        processReady: processFor(handle).ready === true,
        settled: state?.ready === true && state.loading !== true,
        processReadyMs,
        settledMs,
        readyTabCount: processes.filter((process) => process.ready === true).length,
        readyRendererProcessCount: rendererProcessIds.size,
      })
    }

    return {
      baselineReadyTabCount,
      baselineReadyRendererProcessCount,
      candidateCount: candidateIndexes.length,
      samples,
    }
  }})(${JSON.stringify(maxActivations)})`
}

function internalLifecyclePolicyProbeScript(projectPath) {
  return `(${async (fixtureProjectPath) => {
    const bridge = window.__browserShellBenchmark
    const ns = window.webContents
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
    const conversationId = 'chat:lifecycle-policy-e2e'
    const chatUrl = `radius://chat/?id=${encodeURIComponent(conversationId)}`
    const terminalUrl = new URL('radius://terminal/')
    terminalUrl.searchParams.set('scopeId', 'lifecycle-policy-e2e')
    terminalUrl.searchParams.set('conversationId', 'lifecycle-policy-e2e')
    terminalUrl.searchParams.set('terminalInstanceId', 'lifecycle-policy-e2e')
    terminalUrl.searchParams.set('allowHomeDirectory', '1')
    const diffUrl = new URL('radius://diffs/')
    diffUrl.searchParams.set('projectPath', fixtureProjectPath)
    diffUrl.searchParams.set('projectLabel', 'Lifecycle policy E2E')
    const pinnedUrl = 'data:text/html,<title>Lifecycle Pinned</title><main>pinned</main>'
    const pinnedGroupUrl = 'data:text/html,<title>Lifecycle Pinned Group Member</title><main>group</main>'

    const opened = await bridge.openTabSet({
      activeUrl: chatUrl,
      backgroundUrls: [terminalUrl.toString(), diffUrl.toString(), pinnedUrl, pinnedGroupUrl],
      timeoutMs: 30_000,
    })
    const [terminalTabId, diffTabId, pinnedTabId, pinnedGroupTabId] = opened.backgroundTabIds
    const chatTabId = opened.activeTabId
    if ([chatTabId, terminalTabId, diffTabId, pinnedTabId, pinnedGroupTabId]
      .some((tabId) => typeof tabId !== 'number')) {
      return { error: 'failed to create lifecycle policy tabs', opened }
    }

    bridge.seedChatConversation({
      browserTabId: chatTabId,
      conversationId,
      label: 'Lifecycle policy chat',
    })
    ns.applyTabTransaction({
      label: 'lifecycle-policy-e2e.pin-native-tab',
      operations: [{ type: 'setPinned', tab: pinnedTabId, pinned: true }],
    })
    const pinnedGroupId = bridge.createGroupWithTab(pinnedGroupTabId, {
      name: 'Lifecycle pinned group',
      pinned: true,
    })

    const snapshotEntry = (tabId) => {
      const snapshot = ns.getCurrentWindowSnapshot()
      const index = snapshot.ids.indexOf(tabId)
      const handle = snapshot.handles[index]
      const state = snapshot.states[index]
      const diagnostics = handle?.getBrowserSurfaceDiagnostics()
      return {
        id: tabId,
        url: state?.url ?? handle?.url ?? null,
        autoDiscardable: handle?.autoDiscardable ?? state?.autoDiscardable ?? null,
        discarded: handle?.discarded ?? state?.discarded ?? null,
        pinned: handle?.pinned ?? state?.pinned ?? null,
        active: snapshot.activeTabId === tabId,
        highlighted: state?.highlighted ?? null,
        boundToViewport: diagnostics?.boundToViewport ?? null,
        viewportVisible: diagnostics?.viewportVisible ?? null,
        pageVisible: diagnostics?.pageVisible ?? null,
        lifecycleVisibility: diagnostics?.lifecycleVisibility ?? null,
        audible: diagnostics?.media?.audible ?? null,
        beingCaptured: diagnostics?.media?.beingCaptured ?? null,
        processReady: diagnostics?.primaryMainFrameProcess.ready ?? false,
      }
    }
    const waitForAutoDiscardable = async (tabId, expected) => {
      let entry = null
      for (let poll = 0; poll < 200; poll += 1) {
        entry = snapshotEntry(tabId)
        if (entry.autoDiscardable === expected) return entry
        await sleep(25)
      }
      return entry
    }
    const activate = async (tabId) => {
      await bridge.focusTab(tabId, { settleMs: 50 })
      for (let poll = 0; poll < 400; poll += 1) {
        const entry = snapshotEntry(tabId)
        if (entry.active && entry.processReady && entry.discarded === false) return entry
        await sleep(10)
      }
      return snapshotEntry(tabId)
    }

    await sleep(500)
    const initial = {
      chat: await waitForAutoDiscardable(chatTabId, true),
      terminal: await waitForAutoDiscardable(terminalTabId, true),
      diff: await waitForAutoDiscardable(diffTabId, true),
      pinned: await waitForAutoDiscardable(pinnedTabId, false),
      pinnedGroupMember: await waitForAutoDiscardable(pinnedGroupTabId, true),
    }

    await activate(pinnedTabId)
    bridge.setChatFaviconStatus(conversationId, 'streaming')
    const streamingChat = await waitForAutoDiscardable(chatTabId, false)
    bridge.setChatFaviconStatus(conversationId, 'done')
    const unreadChat = await waitForAutoDiscardable(chatTabId, false)
    await activate(chatTabId)
    const readChat = await waitForAutoDiscardable(chatTabId, true)

    bridge.setTerminalCommandRunning(terminalTabId, true)
    const runningTerminal = await waitForAutoDiscardable(terminalTabId, false)
    bridge.setTerminalCommandRunning(terminalTabId, false)
    const idleTerminal = await waitForAutoDiscardable(terminalTabId, true)

    const discardAndReactivate = async (tabId, selector) => {
      await activate(pinnedTabId)
      let backgrounded = snapshotEntry(tabId)
      for (let poll = 0; poll < 200; poll += 1) {
        backgrounded = snapshotEntry(tabId)
        if (!backgrounded.active && backgrounded.viewportVisible === false) break
        await sleep(10)
      }
      const snapshot = ns.getCurrentWindowSnapshot()
      const handle = snapshot.handles[snapshot.ids.indexOf(tabId)]
      const before = snapshotEntry(tabId)
      const discardSucceeded = handle.discard()
      let afterDiscard = snapshotEntry(tabId)
      for (let poll = 0; poll < 200; poll += 1) {
        afterDiscard = snapshotEntry(tabId)
        if (afterDiscard.discarded === true && afterDiscard.processReady === false) break
        await sleep(10)
      }
      const reloadStartedAt = performance.now()
      const afterReload = await activate(tabId)
      let surfaceReady = false
      for (let poll = 0; poll < 400; poll += 1) {
        try {
          surfaceReady = await handle.executeJavaScript(
            `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
          )
        } catch {
          surfaceReady = false
        }
        if (surfaceReady) break
        await sleep(25)
      }
      return {
        backgrounded,
        before,
        discardSucceeded,
        afterDiscard,
        afterReload,
        reloadMs: performance.now() - reloadStartedAt,
        surfaceReady,
      }
    }

    const rehydration = {
      chat: await discardAndReactivate(chatTabId, '.internal-chat-surface'),
      terminal: await discardAndReactivate(terminalTabId, '.xterm-screen'),
      diff: await discardAndReactivate(diffTabId, '#app > *'),
    }
    const finalSnapshot = ns.getCurrentWindowSnapshot()
    return {
      initial,
      transitions: {
        streamingChat,
        unreadChat,
        readChat,
        runningTerminal,
        idleTerminal,
      },
      rehydration,
      pinnedGroupId,
      validation: finalSnapshot.validation,
    }
  }})(${JSON.stringify(projectPath)})`
}

const SCREENSHOT_WORKSPACE_GROUP_SHAPE = [
  { title: 'contentview', kind: 'project-chat', memberIndexes: [2, 3, 4, 5, 6, 7] },
  { title: 'inspector-official', kind: 'project-chat', memberIndexes: [8, 9, 10, 11, 12] },
  { title: 'hw2', kind: 'project-chat', memberIndexes: [13, 14, 15, 16, 17] },
  { title: 'testGroup', kind: null, memberIndexes: [21] },
  { title: 'Group 5', kind: null, memberIndexes: [22] },
]

function assertScreenshotWorkspaceTopology(summary, context) {
  assert.equal(summary.ids.length, 24, context('screenshot workspace must contain all 24 tabs'))
  assert.equal(summary.pinnedCount, 2, context('screenshot workspace must retain both native pinned tabs'))
  assert.equal(summary.groupedCount, 18, context('screenshot workspace must contain all 18 grouped tabs'))
  assert.deepEqual(
    summary.groupShapes.map((group) => ({
      title: group.title,
      kind: group.kind,
      memberIndexes: group.memberIndexes,
    })),
    SCREENSHOT_WORKSPACE_GROUP_SHAPE,
    context('project and ordinary group boundaries must match the screenshot fixture'),
  )
  assert.equal(
    summary.layoutShape.slots.filter((slot) => slot.kind === 'split').length,
    4,
    context('screenshot workspace must contain all four split pairs'),
  )
  assert.equal(summary.layoutShape.slots.length, 20, context('24 tabs with four split pairs must form 20 slots'))
  assert.equal(
    summary.urls.filter((url) => String(url).startsWith('radius://terminal/')).length,
    1,
    context('screenshot workspace must retain its terminal tab'),
  )
  assert.equal(
    summary.urls.filter((url) => String(url).startsWith('radius://diffs/')).length,
    2,
    context('screenshot workspace must retain both diff tabs'),
  )
  assert.equal(
    summary.urls.filter((url) => String(url).startsWith('radius://chat/')).length,
    5,
    context('screenshot workspace must retain all chat tabs'),
  )
  assert.equal(
    summary.groupShapes.filter((group) => group.kind === 'project-chat' && group.pinned).length,
    3,
    context('screenshot workspace must retain all three pinned project groups'),
  )
}

function addTabToRestoredProjectGroupScript() {
  return `(${async () => {
    const bridge = window.__browserShellBenchmark
    const ns = window.webContents
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
    let projectGroup = null
    for (let poll = 0; poll < 200; poll += 1) {
      projectGroup = bridge.tabGroups().find((group) => (
        group.kind === 'project-chat' && typeof group.nativeGroupId === 'number'
      )) ?? null
      if (projectGroup) break
      await sleep(25)
    }
    if (!projectGroup) return { error: 'missing restored project group' }
    const createdTabId = await bridge.addTabToGroupRight(projectGroup.id)
    for (let poll = 0; poll < 200; poll += 1) {
      const snapshot = ns.getCurrentWindowSnapshot()
      const group = bridge.tabGroups().find((candidate) => candidate.id === projectGroup.id)
      const state = snapshot.states.find((candidate) => candidate.id === createdTabId)
      if (group?.tabIds.includes(createdTabId) && state?.groupId === group.nativeGroupId) break
      await sleep(25)
    }
    const snapshot = ns.getCurrentWindowSnapshot()
    const group = bridge.tabGroups().find((candidate) => candidate.id === projectGroup.id) ?? null
    const nativeGroup = snapshot.groups.find((candidate) => (
      Number(candidate.groupId ?? candidate.id) === group?.nativeGroupId
    )) ?? null
    return {
      createdTabId,
      group,
      memberIds: snapshot.states
        .filter((state) => state.groupId === group?.nativeGroupId)
        .map((state) => state.id),
      nativeGroup,
      validation: snapshot.validation,
    }
  }})()`
}

function seedSessionScript(scenario) {
  return `(${async (options) => {
    const ns = window.webContents
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
    const created = []
    if (options.verifyScreenshotWorkspace === true) {
      const initial = ns.getCurrentWindowSnapshot()
      const initialHandle = initial.handles[0]
      const initialUrl = options.urls[0]?.replace('{index}', '0')
      if (!initialHandle || !initialUrl) {
        throw new Error('Screenshot workspace fixture requires an initial tab and URL')
      }
      const initialHistory = initialHandle.navigationHistory.getAllEntries()
      const initialActiveIndex = initialHandle.navigationHistory.getActiveIndex()
      if (initialHistory[initialActiveIndex]?.url !== initialUrl) {
        throw new Error(
          `Screenshot workspace fixture restored the wrong initial URL: ${initialHistory[initialActiveIndex]?.url}`,
        )
      }
    }
    if (options.batchBlankTabs === true) {
      for (;;) {
        const snapshot = ns.getCurrentWindowSnapshot()
        const remaining = options.targetCount - snapshot.ids.length
        if (remaining <= 0) break
        const chunkSize = Math.min(25, remaining)
        const result = ns.applyTabTransaction({
          label: 'restored-session-population-e2e.create-blank-batch',
          operations: Array.from({ length: chunkSize }, () => ({
            type: 'createTab',
            options: { url: 'about:blank', active: false, reusePrewarmed: false },
          })),
        })
        created.push(result?.snapshot?.ids?.length ?? null)
        await sleep(100)
      }
    }
    for (let attempt = 0; attempt < Math.max(60, options.targetCount + 10); attempt += 1) {
      const snapshot = ns.getCurrentWindowSnapshot()
      if (snapshot.ids.length >= options.targetCount) break
      const index = options.verifyScreenshotWorkspace === true
        ? snapshot.ids.length
        : created.length
      const url = options.faviconFixture === true
        ? (() => {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="hsl(${index * 37 % 360} 72% 48%)"/><text x="16" y="21" text-anchor="middle" font-family="sans-serif" font-size="16" fill="white">${index + 1}</text></svg>`
            const favicon = `data:image/svg+xml,${encodeURIComponent(svg)}`
            return `data:text/html,${encodeURIComponent(`<title>pinned-favicon-${index + 1}</title><link rel="icon" href="${favicon}"><main>pinned favicon ${index + 1}</main>`)}`
          })()
        : options.urls[index % options.urls.length].replace('{index}', String(index))
      const opener = options.openerChain === true ? snapshot.ids[0] : undefined
      const result = ns.applyTabTransaction({
        label: 'restored-session-population-e2e.create-probe',
        operations: [{
          type: 'createTab',
          options: { url, active: false, ...(opener ? { opener } : {}) },
        }],
      })
      created.push(result?.snapshot?.ids?.length ?? null)
      await sleep(100)
    }
    let snapshot = ns.getCurrentWindowSnapshot()
    if (options.pinCount > 0 || options.groupCount > 0 || options.activateMiddle) {
      const ids = [...snapshot.ids]
      const operations = []
      const pinIds = options.pinFromEnd === true
        ? ids.slice(Math.max(0, ids.length - options.pinCount))
        : ids.slice(0, options.pinCount)
      for (const tabId of pinIds) {
        operations.push({ type: 'setPinned', tab: tabId, pinned: true })
      }
      if (options.groupCount > 0) {
        const groupStart = Math.max(options.pinCount, ids.length - options.groupCount - 1)
        operations.push({
          type: 'groupTabs',
          tabs: ids.slice(groupStart, groupStart + options.groupCount),
          options: {
            title: options.projectGroup === true ? 'restore-project-group' : 'restore-probe-group',
            color: 'blue',
            ...(options.projectGroup === true
              ? {
                  groupPlacement: { index: options.pinCount },
                  metadata: {
                    electronPersistentTabGroupPlacement: {
                      sectionRank: 0,
                      sectionOrder: 0,
                    },
                    radius: {
                      group: {
                        id: 'project-chat:project:e2e-restore',
                        name: 'restore-project-group',
                        pinned: true,
                        kind: 'project-chat',
                        projectId: 'project:e2e-restore',
                        createdAt: 1,
                      },
                    },
                  },
                }
              : {}),
          },
        })
      }
      if (options.activateMiddle) {
        operations.push({ type: 'activateTab', tab: ids[Math.floor(ids.length / 2)] })
      }
      ns.applyTabTransaction({
        label: 'restored-session-population-e2e.decorate',
        operations,
      })
      await sleep(200)
      snapshot = ns.getCurrentWindowSnapshot()
    }
    if (options.verifyPinnedFavicons === true) {
      for (let poll = 0; poll < 200; poll += 1) {
        snapshot = ns.getCurrentWindowSnapshot()
        const pinned = snapshot.states.filter((state) => state.pinned === true)
        if (
          pinned.length >= options.pinCount &&
          pinned.every((state) => Array.isArray(state.favicons) && state.favicons.length > 0)
        ) break
        await sleep(50)
      }
    }
    if (options.verifyScreenshotWorkspace === true) {
      const ids = [...snapshot.ids]
      if (ids.length !== 24) {
        throw new Error(`Screenshot workspace fixture requires 24 tabs, got ${ids.length}`)
      }
      const projectGroup = (name, sectionOrder, memberIndexes) => ({
        type: 'groupTabs',
        tabs: memberIndexes.map((index) => ids[index]),
        options: {
          title: name,
          color: 'blue',
          groupPlacement: { index: memberIndexes[0] },
          metadata: {
            electronPersistentTabGroupPlacement: { sectionRank: 0, sectionOrder },
            radius: {
              group: {
                id: `project-chat:project:e2e-${name}`,
                name,
                pinned: true,
                kind: 'project-chat',
                projectId: `project:e2e-${name}`,
                createdAt: sectionOrder + 1,
              },
            },
          },
        },
      })
      const ordinaryGroup = (name, memberIndexes) => ({
        type: 'groupTabs',
        tabs: memberIndexes.map((index) => ids[index]),
        options: {
          title: name,
          color: 'grey',
          metadata: { radius: { group: { id: `e2e-${name}`, name, pinned: false } } },
        },
      })
      ns.applyTabTransaction({
        label: 'restored-session-population-e2e.seed-screenshot-workspace-splits',
        operations: [
          { type: 'splitTabs', anchorTab: ids[2], targetTab: ids[3], options: { direction: 'right', size: 0.5 } },
          { type: 'splitTabs', anchorTab: ids[5], targetTab: ids[6], options: { direction: 'right', size: 0.55 } },
          { type: 'splitTabs', anchorTab: ids[10], targetTab: ids[11], options: { direction: 'right', size: 0.5 } },
          { type: 'splitTabs', anchorTab: ids[16], targetTab: ids[17], options: { direction: 'right', size: 0.45 } },
          { type: 'activateTab', tab: ids[3] },
        ],
      })
      // Chromium treats a split as one tab collection for moves and grouping.
      // Build the complete collections first, then group every member of each
      // collection. Grouping first and splitting afterward can make Chromium
      // repartition the original group into an anonymous native group.
      ns.applyTabTransaction({
        label: 'restored-session-population-e2e.seed-screenshot-workspace-groups',
        operations: [
          projectGroup('contentview', 0, [2, 3, 4, 5, 6, 7]),
          projectGroup('inspector-official', 1, [8, 9, 10, 11, 12]),
          projectGroup('hw2', 2, [13, 14, 15, 16, 17]),
          ordinaryGroup('testGroup', [21]),
          ordinaryGroup('Group 5', [22]),
        ],
      })
      await sleep(250)
      snapshot = ns.getCurrentWindowSnapshot()
    }
    if (options.historyDepth > 1 && snapshot.handles.length > 0) {
      const historyHandle = snapshot.handles[Math.min(1, snapshot.handles.length - 1)]
      ns.applyTabTransaction({
        label: 'restored-session-population-e2e.activate-history-tab',
        operations: [{ type: 'activateTab', tab: historyHandle.id }],
      })
      for (let index = 0; index < options.historyDepth; index += 1) {
        const previousLength = historyHandle.navigationHistory.getAllEntries().length
        historyHandle.loadURL(`data:text/html,<title>restore-history-${index}</title><p>${index}</p>`)
        for (let poll = 0; poll < 100; poll += 1) {
          if (
            historyHandle.navigationHistory.getAllEntries().length > previousLength &&
            historyHandle.loading === false
          ) break
          await sleep(50)
        }
      }
      snapshot = ns.getCurrentWindowSnapshot()
    }
    if (options.verifySplitLayout === true) {
      const ids = [...snapshot.ids]
      if (ids.length < 5) {
        throw new Error(`Split restore fixture requires at least five tabs, got ${ids.length}`)
      }
      ns.applyTabTransaction({
        label: 'restored-session-population-e2e.seed-splits',
        operations: [
          {
            type: 'splitTabs',
            anchorTab: ids[0],
            targetTab: ids[1],
            options: { direction: 'right', size: 0.4 },
          },
          {
            type: 'splitTabs',
            anchorTab: ids[3],
            targetTab: ids[4],
            options: { direction: 'down', size: 0.55 },
          },
          { type: 'activateTab', tab: ids[1] },
        ],
      })
      await sleep(200)
      snapshot = ns.getCurrentWindowSnapshot()
    }
    if (options.chatConversation) {
      const conversation = options.chatConversation
      const conversationState = snapshot.states.find((state) => (
        decodeURIComponent(String(state.url ?? '')).includes(conversation.id)
      ))
      if (!conversationState) {
        throw new Error(`No seeded tab carries conversation ${conversation.id}`)
      }
      const seeded = window.__browserShellBenchmark?.seedChatConversation({
        browserTabId: conversationState.id,
        conversationId: conversation.id,
        label: conversation.label,
      })
      if (!seeded) {
        throw new Error('Chat host test bridge could not seed the restored conversation')
      }
      let persisted = false
      for (let poll = 0; poll < 100; poll += 1) {
        const raw = window.localStorage.getItem('browser-shell.chat.host.v2')
        const parsed = raw ? JSON.parse(raw) : null
        persisted = Boolean(parsed && Object.values(parsed.conversationsByScopeId ?? {})
          .flat()
          .some((candidate) => candidate?.id === conversation.id))
        if (persisted) break
        await sleep(25)
      }
      if (!persisted) {
        throw new Error('Chat host did not durably persist the restored conversation fixture')
      }
      // localStorage.setItem lands in the renderer's cache immediately; the
      // chat host asks main to flush it to disk on a short debounce. Crash
      // scenarios kill the app without a quit path, so give that flush time.
      await sleep(options.chatConversation.flushSettleMs ?? 0)
    }
    const histories = snapshot.handles.map((handle) => ({
      id: handle.id,
      activeIndex: handle.navigationHistory.getActiveIndex(),
      entries: handle.navigationHistory.getAllEntries().map((entry) => entry.url),
    }))
    const flattenLayout = (node) => node.kind === 'leaf'
      ? [node]
      : node.children.flatMap(flattenLayout)
    const layoutShape = {
      activeSlotId: snapshot.layout.activeSlotId,
      focusedCellId: snapshot.layout.focusedCellId,
      slots: snapshot.layout.slots.map((slot) => ({
        id: slot.id,
        kind: slot.root.kind,
        axis: slot.root.kind === 'split' ? slot.root.axis : null,
        sizes: slot.root.kind === 'split' ? (slot.root.sizes ?? null) : null,
        leafIndexes: flattenLayout(slot.root).map((leaf) => snapshot.ids.indexOf(leaf.tabId)),
      })),
    }
    return {
      created,
      ids: [...snapshot.ids],
      urls: snapshot.states.map((state) => state.url ?? null),
      metadata: snapshot.states.map((state) => state.metadata ?? null),
      favicons: snapshot.states.map((state) => Array.isArray(state.favicons) ? [...state.favicons] : []),
      pinnedCount: snapshot.states.filter((state) => state.pinned === true).length,
      pinnedFaviconCount: snapshot.states.filter((state) => (
        state.pinned === true && Array.isArray(state.favicons) && state.favicons.length > 0
      )).length,
      renderedPinnedFaviconCount: globalThis.document.querySelectorAll(
        '.tabs-sidebar__pinned-tab .tabs-sidebar__favicon[data-has-image="true"] img, '
        + '.horizontal-pinned-tab .horizontal-pinned-tab__favicon img',
      ).length,
      groupedCount: snapshot.states.filter((state) => typeof state.groupId === 'number' && state.groupId > 0).length,
      groupShapes: snapshot.groups.map((group) => {
        const groupId = Number(group.groupId ?? group.id)
        return {
          title: group.title ?? '',
          color: group.color ?? '',
          collapsed: group.collapsed === true,
          kind: group.metadata?.radius?.group?.kind ?? null,
          placement: group.metadata?.electronPersistentTabGroupPlacement ?? null,
          pinned: group.metadata?.radius?.group?.pinned === true,
          projectId: group.metadata?.radius?.group?.projectId ?? null,
          memberIndexes: snapshot.states
            .map((state, index) => state.groupId === groupId ? index : -1)
            .filter((index) => index >= 0),
        }
      }),
      openerCount: snapshot.states.filter((state) => typeof state.openerTabId === 'number' && state.openerTabId > 0).length,
      histories,
      layoutShape,
      activeIndex: snapshot.ids.indexOf(snapshot.activeTabId),
      groups: snapshot.groups,
      revision: snapshot.revision,
      validation: snapshot.validation,
    }
  }})(${JSON.stringify(scenario)})`
}

function probeChatSurfacesScript(options) {
  return `(${async (probeOptions) => {
    const ns = window.webContents
    const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
    const probeHandle = async (handle) => {
      ns.applyTabTransaction({
        label: 'restored-session-population-e2e.activate-chat-probe',
        operations: [{ type: 'activateTab', tab: handle.id }],
      })
      for (let poll = 0; poll < 200; poll += 1) {
        const snapshot = ns.getCurrentWindowSnapshot()
        const state = snapshot.states.find((candidate) => candidate.id === handle.id)
        if (state?.ready === true && state.loading !== true) break
        await sleep(50)
      }
      let result = null
      for (let poll = 0; poll < 200; poll += 1) {
        result = await handle.executeJavaScript("(() => ({ href: window.location.href, bodyText: document.body?.innerText?.slice(0, 500) ?? '', hasStartScreen: Boolean(document.querySelector('.internal-chat-start-screen')), hasChatSurface: Boolean(document.querySelector('.internal-chat-surface')), hasComposer: Boolean(document.querySelector('[contenteditable=\\\"true\\\"], textarea')) }))()")
        if (result?.hasChatSurface && result?.hasComposer) break
        if (String(result?.bodyText ?? '').includes('Chat not found')) break
        await sleep(50)
      }
      return { id: handle.id, ...result }
    }

    const initialSnapshot = ns.getCurrentWindowSnapshot()
    const initial = []
    for (const handle of initialSnapshot.handles) {
      const state = initialSnapshot.states.find((candidate) => candidate.id === handle.id)
      if (String(state?.url ?? handle.url ?? '').startsWith('radius://chat/')) {
        initial.push(await probeHandle(handle))
      }
    }

    const created = ns.applyTabTransaction({
      label: 'restored-session-population-e2e.create-fresh-chat-probe',
      operations: [{
        type: 'createTab',
        ref: 'fresh-chat',
        options: { url: 'radius://chat/', active: true, reusePrewarmed: false },
      }],
    })
    const freshId = created?.createdTabIds?.['fresh-chat'] ?? created?.snapshot?.activeTabId
    const freshHandle = ns.getCurrentWindowSnapshot().handles.find((handle) => handle.id === freshId)
    const fresh = freshHandle ? await probeHandle(freshHandle) : null
    // This raw native-namespace fixture bypasses Radius TabManager's metadata
    // enrichment. Preserve what it actually created; do not require the fork
    // to synthesize Radius application metadata from a URL.
    const freshMetadata = ns.getCurrentWindowSnapshot().states.find((state) => state.id === freshId)?.metadata ?? null
    const lifecycle = []
    let legacyExtensionEntry = null
    if (freshHandle) {
      const roundTrip = async (stage) => {
        await freshHandle.internalPages.whenReady()
        // Observe a real host-generated snapshot in the actual Radius chat
        // page. Do not manufacture a ready event or a chat snapshot in tests.
        const result = await freshHandle.executeJavaScript(`(${() => new Promise((resolveSnapshot, rejectSnapshot) => {
          const bridge = window.contentViewPage
          if (!bridge) return rejectSnapshot(new Error('Missing actual Radius core bridge'))
          const timer = setTimeout(() => {
            unsubscribe()
            rejectSnapshot(new Error('No host chat:snapshot after page ready command'))
          }, 10000)
          const unsubscribe = bridge.onMessage('chat:snapshot', (snapshot) => {
            if (snapshot?.route?.chatId !== null) return
            window.clearTimeout(timer)
            unsubscribe()
            resolveSnapshot({
              href: window.location.href,
              extensionId: window.chrome?.runtime?.id ?? null,
              timeOrigin: performance.timeOrigin,
              chatId: snapshot.route.chatId,
              receivedSnapshot: true,
              allowedEmbedderChannels: bridge.info.allowedEmbedderChannels,
              allowedPageChannels: bridge.info.allowedPageChannels,
            })
          })
          bridge.postMessage('chat:command', {
            type: 'ready', chatId: null,
            presentationGeneration: window.__radiusNewtabPresentationSeed?.generation ?? null,
            capabilities: { surfaceOwnedTurnHydration: 1 },
          })
        })})()`)
        const ui = await probeHandle(freshHandle)
        const nativeState = ns.getCurrentWindowSnapshot().states.find((state) => state.id === freshHandle.id)
        lifecycle.push({ stage, ...result, ui, nativeMetadata: nativeState?.metadata ?? null })
        return result
      }
      const first = await roundTrip('fresh')
      freshHandle.reload()
      let replaced = false
      for (let poll = 0; poll < 200; poll += 1) {
        try {
          replaced = await freshHandle.executeJavaScript(`performance.timeOrigin !== ${JSON.stringify(first.timeOrigin)} && document.readyState === 'complete'`)
        } catch {
          // The old document's pending script may be cancelled by commit.
        }
        if (replaced) break
        await sleep(50)
      }
      if (!replaced) throw new Error('Same-URL chat reload did not replace its document')
      await roundTrip('same-url-reload')
      freshHandle.loadURL('about:blank?chat-lifecycle-away')
      for (let poll = 0; poll < 200; poll += 1) {
        if (freshHandle.url.includes('chat-lifecycle-away') && !freshHandle.loading) break
        await sleep(50)
      }
      if (!freshHandle.url.includes('chat-lifecycle-away')) throw new Error('Chat navigate-away did not commit')
      freshHandle.goBack()
      for (let poll = 0; poll < 200; poll += 1) {
        if (!freshHandle.url.includes('chat-lifecycle-away') && !freshHandle.loading) break
        await sleep(50)
      }
      await roundTrip('history-return')
      // Stable extension URLs are compatibility aliases: their real packaged
      // page redirects to the Radius WebUI while preserving query and hash.
      // Do not replace that product behavior with a synthetic extension chat.
      const queryAndHash = '?radiusLifecycleProbe=legacy#extension-entry'
      const extensionChatUrl = 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html' + queryAndHash
      const committedUrls = []
      let reachedCompatibilityDestination = false
      const observeCommit = (event) => committedUrls.push(event.url)
      freshHandle.addEventListener('did-navigate', observeCommit)
      try {
        freshHandle.loadURL(extensionChatUrl)
        for (let poll = 0; poll < 200; poll += 1) {
          const current = new URL(freshHandle.url || 'about:blank')
          if (current.protocol === 'radius:' && current.hostname === 'chat' &&
              current.searchParams.get('radiusLifecycleProbe') === 'legacy' &&
              current.hash === '#extension-entry' && !freshHandle.loading) {
            reachedCompatibilityDestination = true
            break
          }
          await sleep(50)
        }
        legacyExtensionEntry = { requestedUrl: extensionChatUrl, committedUrls: [...committedUrls] }
      } finally {
        freshHandle.removeEventListener('did-navigate', observeCommit)
      }
      if (!reachedCompatibilityDestination) {
        throw new Error('Core extension compatibility redirect did not reach chat: ' + JSON.stringify({
          ...legacyExtensionEntry, currentUrl: freshHandle.url, loading: freshHandle.loading,
        }))
      }
      const extensionFirst = await roundTrip('legacy-extension-entry')
      freshHandle.reload()
      replaced = false
      for (let poll = 0; poll < 200; poll += 1) {
        try {
          replaced = await freshHandle.executeJavaScript(`performance.timeOrigin !== ${JSON.stringify(extensionFirst.timeOrigin)} && document.readyState === 'complete'`)
        } catch {
          // Commit cancels pending execution in the replaced document.
        }
        if (replaced) break
        await sleep(50)
      }
      if (!replaced) throw new Error('Chat reload after legacy extension entry did not replace its document')
      await roundTrip('legacy-entry-reload')
      freshHandle.loadURL('about:blank?extension-chat-lifecycle-away')
      for (let poll = 0; poll < 200; poll += 1) {
        if (freshHandle.url.includes('extension-chat-lifecycle-away') && !freshHandle.loading) break
        await sleep(50)
      }
      if (!freshHandle.url.includes('extension-chat-lifecycle-away')) throw new Error('Core extension chat navigate-away did not commit')
      freshHandle.goBack()
      for (let poll = 0; poll < 200; poll += 1) {
        if (!freshHandle.url.includes('extension-chat-lifecycle-away') && !freshHandle.loading) break
        await sleep(50)
      }
      await roundTrip('legacy-entry-history-return')
    }
    return { initial, fresh, freshMetadata, lifecycle, legacyExtensionEntry, expectedConversationId: probeOptions.conversationId }
  }})(${JSON.stringify(options)})`
}

function findSessionFiles(userDataDir) {
  const results = []
  const queue = [userDataDir]
  while (queue.length > 0) {
    const dir = queue.pop()
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        // Session files live at most a few levels deep; skip heavyweight
        // Chromium storage internals.
        if (['Cache', 'Code Cache', 'GPUCache', 'blob_storage', 'IndexedDB', 'Service Worker'].includes(entry.name)) {
          continue
        }
        queue.push(fullPath)
      } else if (
        entry.name === 'BrowserTabSession.json' ||
        entry.name === 'tab-session.json' ||
        dirname(fullPath).endsWith('tab-sessions')
      ) {
        results.push(fullPath)
      }
    }
  }
  return results
}

function readFailedRoute8Diagnostics(userDataDir) {
  const failures = []
  const queue = [userDataDir]
  while (queue.length > 0) {
    const dir = queue.pop()
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (['Cache', 'Code Cache', 'GPUCache', 'blob_storage', 'IndexedDB', 'Service Worker'].includes(entry.name)) continue
        queue.push(fullPath)
        continue
      }
      if (!entry.name.endsWith('.route8-diagnostics.json')) continue
      try {
        const parsed = JSON.parse(readFileSync(fullPath, 'utf8'))
        for (const diagnostic of Array.isArray(parsed) ? parsed : []) {
          if (diagnostic?.status === 'failed') failures.push({ filePath: fullPath, ...diagnostic })
        }
      } catch {
        failures.push({ filePath: fullPath, status: 'failed', trigger: 'diagnostic-file-unreadable' })
      }
    }
  }
  return failures
}

function readPersistedWindows(userDataDir) {
  const windows = []
  const countLayoutNodes = (node) => {
    if (!node || typeof node !== 'object') return { splits: 0, leaves: 0 }
    if (node.kind === 'leaf') return { splits: 0, leaves: 1 }
    if (node.kind !== 'split' || !Array.isArray(node.children)) return { splits: 0, leaves: 0 }
    return node.children.reduce((total, child) => {
      const childCount = countLayoutNodes(child)
      return {
        splits: total.splits + childCount.splits,
        leaves: total.leaves + childCount.leaves,
      }
    }, { splits: 1, leaves: 0 })
  }
  for (const filePath of findSessionFiles(userDataDir)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      const fileWindows = Array.isArray(parsed?.windows) ? parsed.windows : []
      for (const window of fileWindows) {
        const layoutSlots = Array.isArray(window?.layout?.slots) ? window.layout.slots : []
        const layoutCounts = layoutSlots.reduce((total, slot) => {
          const slotCount = countLayoutNodes(slot?.root)
          return {
            splits: total.splits + slotCount.splits,
            leaves: total.leaves + slotCount.leaves,
          }
        }, { splits: 0, leaves: 0 })
        windows.push({
          filePath,
          id: window?.id ?? null,
          tabCount: Array.isArray(window?.tabs) ? window.tabs.length : 0,
          tabUrls: Array.isArray(window?.tabs) ? window.tabs.map((tab) => tab?.url ?? null) : [],
          tabGroupIds: Array.isArray(window?.tabs) ? window.tabs.map((tab) => tab?.groupId ?? null) : [],
          openerCount: Array.isArray(window?.tabs)
            ? window.tabs.filter((tab) => typeof tab?.openerTabId === 'string' && tab.openerTabId.length > 0).length
            : 0,
          historyDepths: Array.isArray(window?.tabs)
            ? window.tabs.map((tab) => Array.isArray(tab?.navigationHistory?.entries)
                ? tab.navigationHistory.entries.length
                : 0)
            : [],
          groups: Array.isArray(window?.groups)
            ? window.groups.map((group) => ({
                id: group?.id ?? null,
                name: group?.name ?? null,
                nativeGroupId: group?.nativeGroupId ?? null,
                tabIds: Array.isArray(group?.tabIds) ? group.tabIds : [],
              }))
            : [],
          layoutSlotCount: layoutSlots.length,
          layoutSplitCount: layoutCounts.splits,
          layoutLeafCount: layoutCounts.leaves,
          updatedAt: window?.updatedAt ?? 0,
        })
      }
    } catch {
      // Mid-write or non-snapshot file; the poll loop retries.
    }
  }
  return windows
}

function maxPersistedTabCount(userDataDir) {
  return readPersistedWindows(userDataDir).reduce((max, window) => Math.max(max, window.tabCount), 0)
}

function extractRestoreMarkers(output) {
  const combined = `${output.stdout}\n${output.stderr}`
  const markers = []
  for (const line of combined.split(/\r?\n/)) {
    if (
      line.includes('main:restore-initial-windows') ||
      line.includes('main:restore-profile-windows') ||
      line.includes('browser-window:native-tab-restore-snapshot') ||
      line.includes('native browser tab restore count mismatch') ||
      line.includes('native browser tab restore diagnostics') ||
      line.includes('browser-window:options-resolved') ||
      line.includes('browser-shell:tab-session-route8') ||
      line.includes('refused to persist') ||
      line.includes('failed to persist tab session')
    ) {
      markers.push(line.trim())
    }
  }
  return markers
}

async function waitForPersistedCount(userDataDir, minimumCount, expectedTopology = {}) {
  const persistDeadline = Date.now() + PERSIST_TIMEOUT_MS
  let stablePolls = 0
  let lastCount = -1
  while (Date.now() < persistDeadline) {
    const windows = readPersistedWindows(userDataDir)
    const count = windows.reduce((max, window) => Math.max(max, window.tabCount), 0)
    const topologyReady = windows.some((window) => (
      window.tabCount >= minimumCount &&
      window.groups.length >= (expectedTopology.groupCount ?? 0) &&
      window.layoutSplitCount >= (expectedTopology.splitCount ?? 0)
    ))
    if (count === lastCount && count >= minimumCount && topologyReady) {
      stablePolls += 1
      if (stablePolls >= PERSIST_STABLE_POLLS) break
    } else {
      stablePolls = 0
    }
    lastCount = count
    await sleep(500)
  }
  return maxPersistedTabCount(userDataDir)
}


// After restore the chat host asks main for every live tab id across windows
// and prunes keys nothing owns (see persisted-tab-state-prune.ts). Wait for
// that reconciliation and return everything needed to explain a drop.
function tabStateReconciliationProbeScript() {
  return `(${async () => {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline && !(window.__radiusChatHostTabStatePrunes?.length > 0)) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 250))
    }
    const raw = window.localStorage.getItem('browser-shell.chat.host.v2')
    const state = raw ? JSON.parse(raw) : {}
    return {
      prunes: window.__radiusChatHostTabStatePrunes ?? [],
      divergences: window.__radiusTabIdentityDivergences ?? [],
      persistedExtrasIds: Object.keys(state.tabExtrasById ?? {}).map(Number).sort((left, right) => left - right),
      liveIds: [...window.webContents.getCurrentWindowSnapshot().ids].sort((left, right) => left - right),
    }
  }})()`
}

function sortedIds(ids) {
  return [...new Set(ids)].map(Number).sort((left, right) => left - right)
}

async function runRestoreScenario(scenario) {
  const electronPath = process.env.RADIUS_PACKAGED_APP_EXEC_PATH ? null : discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), `radius-restored-session-e2e-${scenario.name}-`))
  await seedAuthenticatedRadiusProfile(userDataDir, `restored_session_${scenario.name}`)
  if (scenario.seedOnVirtualDisplay === true) {
    await seedVirtualDisplayInitialSession(
      userDataDir,
      scenario.urls[0]?.replace('{index}', '0'),
    )
  }
  if (scenario.preseedNativeFrozenBlankChat === true) {
    await seedNativeFrozenBlankChatSession(userDataDir)
  }
  const seededLegacyFile = scenario.preseedLegacy === true
    ? await seedLegacyTabSession(userDataDir, scenario.targetCount)
    : null

  let app = null
  let hostClient = null
  // The host renderer owns durable chat state in localStorage. Keep its
  // origin stable across the seed and restore launches; rotating the Vite
  // port creates a different origin and silently discards the very state the
  // scenario is meant to verify.
  const vitePort = 52800 + Math.floor(Math.random() * 1200)

  const launchAndConnect = async () => {
    const cdpPort = 24800 + Math.floor(Math.random() * 1200)
    app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
    hostClient = await connectToHostWindow(cdpPort, vitePort)
  }
  const shutdown = async (force = false) => {
    hostClient?.close()
    hostClient = null
    await stopRadius(app, { force })
    app = null
  }

  try {
    if (scenario.preseedNativeFrozenBlankChat === true) {
      await launchAndConnect()
      const restored = await hostClient.evaluate(snapshotSummaryScript())
      const probe = await hostClient.evaluate(probeChatSurfacesScript({ conversationId: null }), {
        awaitPromise: true,
      })
      const bare = probe.initial.find((entry) => !String(entry.href).includes('id='))
      const context = (message) => [
        `[${scenario.name}] ${message}`,
        `snapshot: ${JSON.stringify(restored)}`,
        `probe: ${JSON.stringify(probe)}`,
        'restore markers:',
        ...extractRestoreMarkers(app.output()),
      ].join('\n')
      assert.equal(restored.ids.length, 1, context('native frozen fixture should restore one tab'))
      assert.ok(bare, context('native frozen fixture should restore the bare chat route'))
      assert.equal(bare.hasStartScreen, true, context('restored frozen chat should render the new-chat start screen'))
      assert.equal(bare.hasChatSurface, true, context('restored frozen chat should render the chat surface'))
      assert.equal(bare.hasComposer, true, context('restored frozen chat should render the composer'))
      assert.ok(probe.fresh, context('fresh chat tab should be created after native frozen restore'))
      assert.equal(probe.fresh.hasStartScreen, true, context('fresh chat tab should render the new-chat start screen'))
      return
    }

    // Seed run: build the session shape, wait for it to persist, quit.
    await launchAndConnect()
    const seeded = await hostClient.evaluate(seedSessionScript(scenario), { awaitPromise: true })
    assert.ok(
      seeded.ids.length >= scenario.targetCount,
      `[${scenario.name}] seed run should reach ${scenario.targetCount} native tabs, got ${seeded.ids.length}: ${JSON.stringify(seeded)}`,
    )
    if (scenario.verifyScreenshotWorkspace === true) {
      assertScreenshotWorkspaceTopology(
        seeded,
        (message) => `[${scenario.name}] seed run: ${message}: ${JSON.stringify(seeded)}`,
      )
    }
    if (scenario.pinCount > 0) {
      assert.ok(
        seeded.pinnedCount >= scenario.pinCount,
        `[${scenario.name}] seed run should pin ${scenario.pinCount} tabs, got ${seeded.pinnedCount}`,
      )
    }
    if (scenario.verifyPinnedFavicons === true) {
      assert.equal(
        seeded.pinnedFaviconCount,
        scenario.pinCount,
        `[${scenario.name}] seed run should observe a favicon for every pinned tab: ${JSON.stringify(seeded)}`,
      )
    }
    if (scenario.groupCount > 0) {
      assert.ok(
        seeded.groupedCount >= scenario.groupCount,
        `[${scenario.name}] seed run should group ${scenario.groupCount} tabs, got ${seeded.groupedCount}`,
      )
      if (scenario.projectGroup === true) {
        assert.deepEqual(
          seeded.groupShapes[0]?.memberIndexes,
          Array.from({ length: scenario.groupCount }, (_, index) => scenario.pinCount + index),
          `[${scenario.name}] project groups must occupy the native Projects-first prefix: ${JSON.stringify(seeded)}`,
        )
      }
    }
    if (scenario.openerChain === true) {
      assert.ok(
        seeded.openerCount >= scenario.targetCount - 1,
        `[${scenario.name}] seed run should preserve an opener chain, got ${seeded.openerCount}: ${JSON.stringify(seeded)}`,
      )
    }
    if (scenario.historyDepth > 1) {
      const seededHistoryDepth = Math.max(0, ...seeded.histories.map((history) => history.entries.length))
      assert.ok(
        seededHistoryDepth >= scenario.historyDepth,
        `[${scenario.name}] seed run should reach history depth ${scenario.historyDepth}, got ${seededHistoryDepth}: ${JSON.stringify(seeded)}`,
      )
    }
    const expectedPersistedTopology = {
      groupCount: seeded.groupShapes.length,
      splitCount: seeded.layoutShape.slots.filter((slot) => slot.kind === 'split').length,
    }
    let persistedTabCount = await waitForPersistedCount(
      userDataDir,
      scenario.targetCount,
      expectedPersistedTopology,
    )
    assert.ok(
      persistedTabCount >= scenario.targetCount,
      [
        `[${scenario.name}] session persistence should record ${scenario.targetCount} tabs before shutdown, got ${persistedTabCount}`,
        `seeded native tabs: ${JSON.stringify(seeded)}`,
        `persisted windows: ${JSON.stringify(readPersistedWindows(userDataDir), null, 2)}`,
        'persistence markers:',
        ...extractRestoreMarkers(app.output()),
      ].join('\n'),
    )
    const persistedSeedWindow = readPersistedWindows(userDataDir)
      .find((window) => window.tabCount >= scenario.targetCount)
    assert.ok(
      persistedSeedWindow &&
        persistedSeedWindow.groups.length >= expectedPersistedTopology.groupCount &&
        persistedSeedWindow.layoutSplitCount >= expectedPersistedTopology.splitCount,
      [
        `[${scenario.name}] persisted seed topology must include ${expectedPersistedTopology.groupCount} groups and ${expectedPersistedTopology.splitCount} splits before shutdown`,
        `persisted windows: ${JSON.stringify(readPersistedWindows(userDataDir), null, 2)}`,
      ].join('\n'),
    )
    if (seededLegacyFile) {
      assert.equal(
        existsSync(seededLegacyFile),
        false,
        `[${scenario.name}] equivalent native readback should retire the legacy session file`,
      )
    }
    const seededPinnedCount = seeded.pinnedCount
    const seededGroupedCount = seeded.groupedCount
    const seededGroupShapes = seeded.groupShapes
    const seededOpenerCount = seeded.openerCount
    const seededHistoryDepth = Math.max(0, ...seeded.histories.map((history) => history.entries.length))
    const seededLayoutShape = seeded.layoutShape
    if (scenario.verifySplitLayout === true) {
      assert.equal(
        seededLayoutShape.slots.filter((slot) => slot.kind === 'split').length,
        2,
        `[${scenario.name}] seed run should create two native split slots: ${JSON.stringify(seeded)}`,
      )
      assert.deepEqual(
        seededLayoutShape.slots.map((slot) => slot.leafIndexes),
        [[0, 1], [2], [3, 4], [5]],
        `[${scenario.name}] seed split blocks must retain tab-strip order: ${JSON.stringify(seeded)}`,
      )
    }
    // The ids live before shutdown are what restore must hand back and what
    // the chat host's per-tab state (persisted by the host itself, keyed by
    // these ids) must find live again.
    let previousCycleIds = sortedIds(seeded.ids)
    await shutdown(scenario.crashAfterSeed === true)

    // Restore cycles: every relaunch must expose the full persisted session
    // through the native model, and re-persist it without loss.
    for (let cycle = 1; cycle <= scenario.cycles; cycle += 1) {
      await launchAndConnect()
      const convergenceStartedAt = Date.now()

      // The bridge is ready before restore adoption settles; give the model a
      // bounded window to converge instead of asserting on the first read.
      let restored = null
      const restoreDeadline = Date.now() + 30_000
      while (Date.now() < restoreDeadline) {
        restored = await hostClient.evaluate(snapshotSummaryScript())
        const restoredAllTabs = restored.ids.length >= persistedTabCount
        const restoredPinnedFavicons = scenario.verifyPinnedFavicons !== true || (
          restored.pinnedFaviconCount >= seededPinnedCount &&
          restored.renderedPinnedFaviconCount >= seededPinnedCount
        )
        if (restoredAllTabs && restoredPinnedFavicons) break
        await sleep(1000)
      }
      const restoreConvergenceMs = Date.now() - convergenceStartedAt

      const markers = extractRestoreMarkers(app.output())
      const context = (message) => [
        `[${scenario.name}] cycle ${cycle}: ${message}`,
        `snapshot: ${JSON.stringify(restored)}`,
        `persisted windows: ${JSON.stringify(readPersistedWindows(userDataDir), null, 2)}`,
        'restore markers:',
        ...markers,
      ].join('\n')

      assert.equal(
        restored.ids.length,
        persistedTabCount,
        context(`restored native tab count must match persisted session (expected ${persistedTabCount}, actual ${restored.ids.length})`),
      )
      if (Number.isFinite(scenario.maxPostBridgeConvergenceMs)) {
        assert.ok(
          restoreConvergenceMs <= scenario.maxPostBridgeConvergenceMs,
          context(`restore model must converge within ${scenario.maxPostBridgeConvergenceMs}ms after the host bridge (actual ${restoreConvergenceMs}ms)`),
        )
      }
      if (process.env.RADIUS_RESTORE_PERF_LOG === '1') {
        console.log('[radius-restore-performance]', JSON.stringify({
          scenario: scenario.name,
          cycle,
          restoreConvergenceMs,
          tabCount: restored.ids.length,
          groupCount: restored.groupShapes.length,
          splitSlotCount: restored.layoutShape.slots.filter((slot) => slot.kind === 'split').length,
          readyTabCount: restored.readyTabCount,
          readyRendererProcessCount: restored.readyRendererProcessCount,
          readyTabIndexes: restored.readyTabIndexes,
        }))
      }
      assert.equal(
        restored.pinnedCount,
        seededPinnedCount,
        context(`restored pinned partition must match seed (expected ${seededPinnedCount}, actual ${restored.pinnedCount})`),
      )
      if (scenario.verifyPinnedFavicons === true) {
        assert.equal(
          restored.pinnedFaviconCount,
          seededPinnedCount,
          context(`restored native pinned tabs must retain every favicon (expected ${seededPinnedCount}, actual ${restored.pinnedFaviconCount})`),
        )
        assert.equal(
          restored.renderedPinnedFaviconCount,
          seededPinnedCount,
          context(`restored pinned-tab UI must render every favicon (expected ${seededPinnedCount}, actual ${restored.renderedPinnedFaviconCount})`),
        )
      }
      assert.equal(
        restored.groupedCount,
        seededGroupedCount,
        context(`restored group membership must match seed (expected ${seededGroupedCount}, actual ${restored.groupedCount})`),
      )
      if (scenario.groupCount > 0) {
        assert.deepEqual(
          restored.groupShapes,
          seededGroupShapes,
          context('restored group visuals, member order, and group-block position must match seed'),
        )
        for (const group of restored.groupShapes) {
          const contiguous = group.memberIndexes.every((index, memberIndex) => (
            memberIndex === 0 || index === group.memberIndexes[memberIndex - 1] + 1
          ))
          assert.equal(contiguous, true, context(`restored group members must stay contiguous: ${JSON.stringify(group)}`))
        }
      }
      assert.equal(
        restored.openerCount,
        seededOpenerCount,
        context(`restored opener relationships must match seed (expected ${seededOpenerCount}, actual ${restored.openerCount})`),
      )
      const restoredHistoryDepth = Math.max(0, ...restored.histories.map((history) => history.entries.length))
      assert.ok(
        restoredHistoryDepth >= seededHistoryDepth,
        context(`restored navigation history must keep depth ${seededHistoryDepth}, actual ${restoredHistoryDepth}`),
      )
      assert.deepEqual(
        readFailedRoute8Diagnostics(userDataDir),
        [],
        context('route-8 bridge must not record divergence or automatic fallback'),
      )

      // Tab identity across the relaunch. The fork persists its id generator
      // and restore reuses each tab's persisted id, so the restored ids must be
      // exactly the ids that were live before shutdown; the chat host's
      // per-tab state then rebinds by itself and its reconciliation must drop
      // nothing. Anything dropped is printed with the id sets on both sides so
      // the reason (an id restore did not reuse, a tab that did not come back)
      // is visible, not inferred.
      const restoredIds = sortedIds(restored.ids)
      const tabState = await hostClient.evaluate(tabStateReconciliationProbeScript(), { awaitPromise: true })
      console.log('[radius-restore-tab-state]', JSON.stringify({
        scenario: scenario.name,
        cycle,
        previousCycleIds,
        restoredIds,
        persistedExtrasIds: tabState.persistedExtrasIds,
        prunes: tabState.prunes,
        divergences: tabState.divergences,
      }))
      assert.deepEqual(
        restoredIds,
        previousCycleIds,
        context(`restored tab ids must be the persisted ids (missing ${JSON.stringify(previousCycleIds.filter((id) => !restoredIds.includes(id)))}, new ${JSON.stringify(restoredIds.filter((id) => !previousCycleIds.includes(id)))})`),
      )
      assert.deepEqual(
        tabState.divergences,
        [],
        context('renderer handle id and fork browserTabId must agree for every tab'),
      )
      assert.ok(
        tabState.prunes.length >= 1,
        context('chat host must reconcile persisted per-tab state after restore'),
      )
      const [prune] = tabState.prunes
      assert.deepEqual(
        prune.drop,
        [],
        context(`chat host reconciliation must not drop state for any tab (live ${prune.liveCount} across ${prune.windowCount} window(s))`),
      )
      previousCycleIds = restoredIds
      if (scenario.verifySplitLayout === true) {
        assert.deepEqual(
          restored.layoutShape,
          seededLayoutShape,
          context('restored split topology, pane order, axes, sizes, active slot, and focused pane must match seed'),
        )
      }
      if (scenario.verifyScreenshotWorkspace === true) {
        assertScreenshotWorkspaceTopology(restored, context)
        // Native restore is capped at four surfaces (the active split plus two
        // protected eager tabs). Radius may materialize one additional chat
        // surface while its renderer adopts the native model, so keep the
        // end-to-end product budget explicit and independently bounded.
        assert.ok(restored.readyTabCount <= 5, context('restore must not eagerly materialize dormant background tabs'))
        assert.ok(restored.readyRendererProcessCount <= 5, context('restore must keep the tab renderer-process budget bounded'))
      }

      if (
        Number.isFinite(scenario.progressiveActivationCount) &&
        scenario.progressiveActivationCount > 0 &&
        cycle === scenario.cycles
      ) {
        const activationScaling = await hostClient.evaluate(
          progressiveRestoredTabActivationScript(scenario.progressiveActivationCount),
          { awaitPromise: true },
        )
        const samples = activationScaling.samples ?? []
        assert.equal(
          samples.length,
          scenario.progressiveActivationCount,
          context(`progressive activation must measure ${scenario.progressiveActivationCount} dormant tabs: ${JSON.stringify(activationScaling)}`),
        )
        assert.equal(
          samples.every((sample) => sample.selected && sample.processReady && sample.settled),
          true,
          context(`every progressively activated tab must become selected and ready: ${JSON.stringify(activationScaling)}`),
        )
        assert.ok(
          Math.max(...samples.map((sample) => sample.processReadyMs)) < 3_000,
          context(`progressive activation must materialize each renderer within 3000ms: ${JSON.stringify(activationScaling)}`),
        )
        assert.ok(
          Math.max(...samples.map((sample) => sample.settledMs)) < 8_000,
          context(`progressive activation must settle each tab within 8000ms: ${JSON.stringify(activationScaling)}`),
        )
        const median = (values) => {
          const sorted = [...values].sort((left, right) => left - right)
          return sorted[Math.floor(sorted.length / 2)]
        }
        const comparisonSize = Math.min(4, Math.floor(samples.length / 2))
        const earlyMedian = median(samples.slice(0, comparisonSize).map((sample) => sample.processReadyMs))
        const lateMedian = median(samples.slice(-comparisonSize).map((sample) => sample.processReadyMs))
        assert.ok(
          lateMedian < Math.max(1_500, earlyMedian * 5),
          context(`activation latency must not grow superlinearly as renderers accumulate: ${JSON.stringify(activationScaling)}`),
        )
        assert.equal(
          samples.every((sample, index) => (
            sample.readyTabCount <= activationScaling.baselineReadyTabCount + ((index + 1) * 2) &&
            sample.readyRendererProcessCount <= activationScaling.baselineReadyRendererProcessCount + ((index + 1) * 2)
          )),
          true,
          context(`renderer growth must stay bounded by activated tab collections: ${JSON.stringify(activationScaling)}`),
        )
        const afterActivation = await hostClient.evaluate(snapshotSummaryScript())
        assertScreenshotWorkspaceTopology(afterActivation, context)
        if (process.env.RADIUS_RESTORE_PERF_LOG === '1') {
          console.log('[radius-restore-activation-scaling]', JSON.stringify({
            scenario: scenario.name,
            cycle,
            ...activationScaling,
            earlyMedian,
            lateMedian,
          }))
        }
      }

      if (scenario.verifyLifecyclePolicy === true && cycle === scenario.cycles) {
        const lifecyclePolicy = await hostClient.evaluate(internalLifecyclePolicyProbeScript(radiusRoot), {
          awaitPromise: true,
        })
        assert.equal(
          lifecyclePolicy.error,
          undefined,
          context(`lifecycle policy probe must create every fixture tab: ${JSON.stringify(lifecyclePolicy)}`),
        )

        const expectedInitialEligibility = {
          chat: true,
          terminal: true,
          diff: true,
          pinned: false,
          pinnedGroupMember: true,
        }
        for (const [kind, expected] of Object.entries(expectedInitialEligibility)) {
          assert.equal(
            lifecyclePolicy.initial?.[kind]?.autoDiscardable,
            expected,
            context(`${kind} discard eligibility must be ${expected}: ${JSON.stringify(lifecyclePolicy)}`),
          )
        }
        assert.equal(
          lifecyclePolicy.initial?.pinned?.pinned,
          true,
          context(`the native pinned fixture must remain pinned: ${JSON.stringify(lifecyclePolicy)}`),
        )
        assert.ok(
          lifecyclePolicy.pinnedGroupId,
          context(`the pinned-group fixture must create a native group: ${JSON.stringify(lifecyclePolicy)}`),
        )

        const expectedTransitions = {
          streamingChat: false,
          unreadChat: false,
          readChat: true,
          runningTerminal: false,
          idleTerminal: true,
        }
        for (const [state, expected] of Object.entries(expectedTransitions)) {
          assert.equal(
            lifecyclePolicy.transitions?.[state]?.autoDiscardable,
            expected,
            context(`${state} discard eligibility must be ${expected}: ${JSON.stringify(lifecyclePolicy)}`),
          )
        }

        for (const [kind, rehydration] of Object.entries(lifecyclePolicy.rehydration ?? {})) {
          assert.equal(
            rehydration.discardSucceeded,
            true,
            context(`${kind} must accept a direct Chromium discard: ${JSON.stringify(lifecyclePolicy)}`),
          )
          assert.equal(
            rehydration.afterDiscard?.discarded,
            true,
            context(`${kind} must enter the discarded state: ${JSON.stringify(lifecyclePolicy)}`),
          )
          assert.equal(
            rehydration.afterDiscard?.processReady,
            false,
            context(`${kind} must release its renderer after discard: ${JSON.stringify(lifecyclePolicy)}`),
          )
          assert.equal(
            rehydration.afterReload?.discarded,
            false,
            context(`${kind} must leave the discarded state when selected: ${JSON.stringify(lifecyclePolicy)}`),
          )
          assert.equal(
            rehydration.afterReload?.processReady,
            true,
            context(`${kind} must recreate its renderer when selected: ${JSON.stringify(lifecyclePolicy)}`),
          )
          assert.equal(
            rehydration.surfaceReady,
            true,
            context(`${kind} must restore its interactive surface after rehydration: ${JSON.stringify(lifecyclePolicy)}`),
          )
          assert.ok(
            rehydration.reloadMs < 8_000,
            context(`${kind} must rehydrate within 8000ms: ${JSON.stringify(lifecyclePolicy)}`),
          )
        }
        assert.deepEqual(
          Object.keys(lifecyclePolicy.rehydration ?? {}).sort(),
          ['chat', 'diff', 'terminal'],
          context(`the lifecycle probe must exercise chat, diff, and terminal rehydration: ${JSON.stringify(lifecyclePolicy)}`),
        )
        assert.equal(
          lifecyclePolicy.validation?.valid,
          true,
          context(`lifecycle transitions must preserve a valid native tab model: ${JSON.stringify(lifecyclePolicy)}`),
        )
        if (process.env.RADIUS_RESTORE_PERF_LOG === '1') {
          console.log('[radius-lifecycle-policy]', JSON.stringify({
            scenario: scenario.name,
            cycle,
            ...lifecyclePolicy,
          }))
        }
      }

      if (scenario.verifyChatSurfaces === true) {
        const probe = await hostClient.evaluate(probeChatSurfacesScript({
          conversationId: scenario.chatConversation.id,
        }), { awaitPromise: true })
        const bare = probe.initial.find((entry) => !String(entry.href).includes('id='))
        const restoredConversation = probe.initial.find((entry) => (
          decodeURIComponent(String(entry.href)).includes(scenario.chatConversation.id)
        ))
        const restoredConversationMetadata = restored.metadata.find((metadata) => (
          metadata?.radius?.chat?.conversationId === scenario.chatConversation.id
        ))

        assert.ok(bare, context(`restored session should contain a bare chat start page: ${JSON.stringify(probe)}`))
        assert.equal(bare.hasStartScreen, true, context(`restored bare chat should render the new-chat start screen: ${JSON.stringify(probe)}`))
        assert.equal(bare.hasChatSurface, true, context(`restored bare chat should render the chat surface: ${JSON.stringify(probe)}`))
        assert.equal(bare.hasComposer, true, context(`restored bare chat should render the composer: ${JSON.stringify(probe)}`))

        assert.ok(restoredConversation, context(`restored conversation route should keep its chat id: ${JSON.stringify(probe)}`))
        assert.equal(
          String(restoredConversation.bodyText).includes('Chat not found'),
          false,
          context(`restored conversation should resolve from durable chat state: ${JSON.stringify(probe)}`),
        )
        assert.equal(restoredConversation.hasChatSurface, true, context(`restored conversation should render the chat surface: ${JSON.stringify(probe)}`))
        assert.equal(restoredConversation.hasComposer, true, context(`restored conversation should render the composer: ${JSON.stringify(probe)}`))
        assert.ok(restoredConversationMetadata, context(`native session metadata should retain the restored conversation id: ${JSON.stringify(restored.metadata)}`))

        assert.ok(probe.fresh, context(`creating a fresh chat tab should return a live handle: ${JSON.stringify(probe)}`))
        assert.equal(probe.fresh.hasStartScreen, true, context(`fresh chat tab should render the new-chat start screen: ${JSON.stringify(probe)}`))
        assert.equal(probe.fresh.hasChatSurface, true, context(`fresh chat tab should render the chat surface: ${JSON.stringify(probe)}`))
        assert.equal(probe.fresh.hasComposer, true, context(`fresh chat tab should render the composer: ${JSON.stringify(probe)}`))
        assert.deepEqual(probe.lifecycle.map((entry) => entry.stage), [
          'fresh', 'same-url-reload', 'history-return',
          'legacy-extension-entry', 'legacy-entry-reload', 'legacy-entry-history-return',
        ])
        assert.ok(probe.legacyExtensionEntry?.committedUrls.includes(probe.legacyExtensionEntry.requestedUrl), context('observe the real fixed-identity extension compatibility page commit'))
        for (const entry of probe.lifecycle) {
          assert.equal(entry.receivedSnapshot, true, context(`actual chat bridge must receive a host snapshot: ${JSON.stringify(entry)}`))
          assert.equal(entry.ui.hasStartScreen, true, context(`chat start screen must render after ${entry.stage}`))
          assert.equal(entry.ui.hasChatSurface, true, context(`chat surface must render after ${entry.stage}`))
          assert.equal(entry.ui.hasComposer, true, context(`chat composer must render after ${entry.stage}`))
          assert.equal(entry.chatId, null, context('readiness must not create a conversation'))
          const pageUrl = new URL(entry.href)
          assert.equal(entry.ui.id, probe.fresh.id, context('keep the native tab identity through each lifecycle transition'))
          assert.deepEqual(entry.nativeMetadata, probe.freshMetadata, context('do not change fixture metadata during chat lifecycle recovery'))
          assert.equal(pageUrl.protocol, 'radius:')
          assert.equal(pageUrl.hostname, 'chat', context('preserve the current Radius WebUI chat implementation'))
          if (entry.stage.startsWith('legacy-')) {
            assert.equal(pageUrl.searchParams.get('radiusLifecycleProbe'), 'legacy', context('extension compatibility redirect must preserve the query'))
            assert.equal(pageUrl.hash, '#extension-entry', context('extension compatibility redirect must preserve the fragment'))
          }
          assert.ok(entry.allowedEmbedderChannels.includes('chat:snapshot'))
          assert.ok(entry.allowedPageChannels.includes('chat:command'))
          assert.ok(!entry.allowedPageChannels.includes('followup:forbidden'))
        }
        assert.notEqual(probe.lifecycle[0].timeOrigin, probe.lifecycle[1].timeOrigin, context('same-URL reload must replace the document'))
        assert.notEqual(probe.lifecycle[3].timeOrigin, probe.lifecycle[4].timeOrigin, context('same-URL reload after legacy extension entry must replace the document'))
      }

      if (scenario.mutateRestoredProjectGroup === true) {
        const mutation = await hostClient.evaluate(addTabToRestoredProjectGroupScript(), {
          awaitPromise: true,
        })
        assert.ok(mutation.createdTabId, context(`restored project group should create a new member: ${JSON.stringify(mutation)}`))
        assert.ok(
          mutation.group?.tabIds.includes(mutation.createdTabId),
          context(`restored project model should adopt the new member: ${JSON.stringify(mutation)}`),
        )
        assert.ok(
          mutation.memberIds.includes(mutation.createdTabId),
          context(`restored native group should adopt the new member: ${JSON.stringify(mutation)}`),
        )
        assert.deepEqual(
          mutation.nativeGroup?.metadata?.electronPersistentTabGroupPlacement,
          { sectionRank: 0, sectionOrder: 0 },
          context(`restored project group should retain its durable Projects-first placement: ${JSON.stringify(mutation)}`),
        )
        assert.equal(mutation.validation.valid, true, context(`restored project mutation must keep a valid native model: ${JSON.stringify(mutation)}`))
      }

      if (cycle < scenario.cycles) {
        // Let the restored session re-persist before the next cycle so a
        // restore -> save round trip that drops tabs is caught.
        persistedTabCount = await waitForPersistedCount(userDataDir, persistedTabCount)
        assert.equal(
          persistedTabCount,
          restored.ids.length,
          context(`re-persisted session must keep every restored tab (persisted ${persistedTabCount})`),
        )
      }
      await shutdown(scenario.crashEveryCycle === true && cycle < scenario.cycles)
    }
  } catch (error) {
    if (app) {
      const output = app.output()
      error.message += `\n\n--- Radius stdout tail ---\n${output.stdout.slice(-12_000)}\n--- Radius stderr tail ---\n${output.stderr.slice(-12_000)}`
    }
    throw error
  } finally {
    hostClient?.close()
    await stopRadius(app)
    if (process.env.RADIUS_RESTORE_E2E_KEEP_TEMP === '1') {
      console.error(`[restored-session-e2e] preserved user data: ${userDataDir}`)
    } else {
      await removeTempDir(userDataDir)
    }
  }
}

const SCENARIOS = [
  {
    name: 'legacy-migration',
    targetCount: 3,
    urls: ['about:blank?legacy-migration-{index}'],
    pinCount: 1,
    groupCount: 0,
    activateMiddle: true,
    cycles: 1,
    preseedLegacy: true,
  },
  {
    name: 'single-tab',
    targetCount: 1,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 1,
  },
  {
    name: 'two-tabs',
    targetCount: 2,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 1,
  },
  {
    name: 'plain',
    targetCount: TARGET_TAB_COUNT,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 1,
  },
  {
    name: 'realistic-mixed',
    targetCount: TARGET_TAB_COUNT,
    urls: ['radius://chat/', 'about:blank?restore-probe-{index}', 'radius://chat/'],
    pinCount: 2,
    groupCount: 0,
    activateMiddle: true,
    cycles: 1,
  },
  {
    name: 'split-layout-roundtrip',
    targetCount: 6,
    urls: ['radius://chat/', 'about:blank?split-restore-{index}', 'radius://chat/'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 2,
    verifySplitLayout: true,
  },
  {
    name: 'screenshot-mixed-workspace',
    targetCount: 24,
    urls: [
      'data:text/html,<title>Pinned GitHub</title><main>GitHub</main>',
      'data:text/html,<title>Pinned Tools</title><main>Tools</main>',
      'data:text/html,<title>Free Faces</title><main>Free Faces</main>',
      'data:text/html,<title>Home</title><main>Home</main>',
      'data:text/html,<title>YouTube</title><main>YouTube</main>',
      'radius://chat/?id=chat%3Ae2e-contentview-test-content',
      `radius://diffs/?projectPath=${encodeURIComponent(radiusRoot)}&projectLabel=contentview&mode=branch&baseBranch=main`,
      'radius://chat/?id=chat%3Ae2e-contentview-overview',
      'data:text/html,<title>ICANN Lookup</title><main>ICANN Lookup</main>',
      'data:text/html,<title>Google AI Studio</title><main>Google AI Studio</main>',
      'radius://chat/?id=chat%3Ae2e-inspector-fix',
      `radius://diffs/?projectPath=${encodeURIComponent(join(radiusRoot, 'radius'))}&projectLabel=inspector-official&mode=branch&baseBranch=main`,
      'radius://chat/?id=chat%3Ae2e-poem-request',
      'radius://chat/?id=chat%3Ae2e-hw2',
      'radius://terminal/?scopeId=e2e-hw2&conversationId=e2e-hw2&terminalInstanceId=e2e-hw2&allowHomeDirectory=1',
      'data:text/html,<title>Michael Klikushin | LinkedIn</title><main>LinkedIn</main>',
      'data:text/html,<title>Home / X</title><main>X</main>',
      'data:text/html,<title>Michael Klikushin | LinkedIn</title><main>LinkedIn</main>',
      'data:text/html,<title>Inbox</title><main>Inbox</main>',
      'data:text/html,<title>GT Login</title><main>GT Login</main>',
      'data:text/html,<title>Welcome to Autumn</title><main>Autumn</main>',
      'data:text/html,<title>Marble</title><main>Marble</main>',
      'data:text/html,<title>YouTube</title><main>YouTube</main>',
      'data:text/html,<title>Developer Hub | Slack Developers</title><main>Slack Developers</main>',
    ],
    pinCount: 2,
    groupCount: 0,
    activateMiddle: false,
    cycles: 2,
    verifyScreenshotWorkspace: true,
    progressiveActivationCount: 15,
    maxPostBridgeConvergenceMs: 2_000,
    seedOnVirtualDisplay: true,
  },
  {
    name: 'nine-pinned-favicons',
    targetCount: 10,
    urls: ['about:blank'],
    pinCount: 9,
    pinFromEnd: true,
    groupCount: 0,
    activateMiddle: false,
    cycles: 1,
    faviconFixture: true,
    verifyPinnedFavicons: true,
  },
  {
    name: 'chat-surface-recovery',
    targetCount: 2,
    urls: ['radius://chat/?id=chat%3Ae2e-restored'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: true,
    cycles: 1,
    verifyChatSurfaces: true,
    chatConversation: {
      id: 'chat:e2e-restored',
      label: 'Restored E2E chat',
      createdAt: 1_750_000_000_000,
    },
  },
  {
    // Same fixture as chat-surface-recovery, but the seed run is SIGKILLed:
    // the conversation must survive on disk without the quit-time flush.
    name: 'chat-surface-recovery-sigkill',
    targetCount: 2,
    urls: ['radius://chat/?id=chat%3Ae2e-restored-sigkill'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: true,
    cycles: 1,
    crashAfterSeed: true,
    verifyChatSurfaces: true,
    chatConversation: {
      id: 'chat:e2e-restored-sigkill',
      label: 'Restored E2E chat (sigkill)',
      createdAt: 1_750_000_000_000,
      flushSettleMs: 1_000,
    },
  },
  {
    name: 'internal-lifecycle-policy',
    targetCount: 1,
    urls: ['about:blank?lifecycle-policy-seed'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 1,
    verifyLifecyclePolicy: true,
    seedOnVirtualDisplay: true,
  },
  {
    name: 'native-frozen-blank-chat',
    targetCount: 1,
    urls: ['radius://chat/'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 0,
    preseedNativeFrozenBlankChat: true,
  },
  {
    name: 'double-cycle',
    targetCount: TARGET_TAB_COUNT,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    cycles: 2,
  },
  {
    name: 'native-group-membership',
    targetCount: TARGET_TAB_COUNT,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 0,
    groupCount: 3,
    activateMiddle: false,
    cycles: 1,
  },
  {
    name: 'native-project-group-membership',
    targetCount: TARGET_TAB_COUNT,
    urls: ['about:blank?restore-project-probe-{index}'],
    pinCount: 0,
    groupCount: 3,
    projectGroup: true,
    mutateRestoredProjectGroup: true,
    activateMiddle: false,
    cycles: 1,
  },
  {
    name: 'sigkill-restart',
    targetCount: TARGET_TAB_COUNT,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 2,
    groupCount: 3,
    activateMiddle: true,
    crashAfterSeed: true,
    cycles: 1,
  },
  {
    name: 'opener-deep-history',
    targetCount: 6,
    urls: ['about:blank?restore-probe-{index}'],
    pinCount: 0,
    groupCount: 0,
    activateMiddle: false,
    openerChain: true,
    historyDepth: 4,
    cycles: 1,
  },
  {
    name: 'hundred-tabs',
    targetCount: 100,
    urls: ['about:blank'],
    pinCount: 5,
    groupCount: 10,
    activateMiddle: true,
    batchBlankTabs: true,
    cycles: 1,
  },
]

const route8HundredTabSoak = process.env.RADIUS_ROUTE8_HUNDRED_TAB_SOAK === '1'
if (route8HundredTabSoak) {
  const hundredTabs = SCENARIOS.find((scenario) => scenario.name === 'hundred-tabs')
  if (hundredTabs) {
    hundredTabs.cycles = 10
    hundredTabs.crashAfterSeed = true
    hundredTabs.crashEveryCycle = true
  }
}

const requestedScenarioNames = new Set(
  String(process.env.RADIUS_RESTORE_E2E_SCENARIOS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean),
)
const selectedScenarios = requestedScenarioNames.size > 0
  ? SCENARIOS.filter((scenario) => requestedScenarioNames.has(scenario.name))
  : SCENARIOS

if (process.platform !== 'darwin') {
  test('Radius restores every persisted tab into the native tab model', { skip: 'macOS local Electron smoke only' }, () => {})
} else {
  for (const scenario of selectedScenarios) {
    const options = { timeout: 900_000, ...(scenario.todo ? { todo: scenario.todo } : {}) }
    test(`Radius restores every persisted tab into the native tab model (${scenario.name})`, options, async () => {
      await runRestoreScenario(scenario)
    })
  }
}
