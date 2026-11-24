/* global process */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const radiusRoot = join(repoRoot, 'radius')
// A copy of the Electron fork's spec/fixtures/extensions/chrome-action-popup-target,
// so this Radius test does not need the fork checked out.
const extensionFixturePath = join(__dirname, 'fixtures/chrome-action-popup-target')
const APP_READY_TIMEOUT_MS = 120_000
const COMMAND_TIMEOUT_MS = 20_000
const CHROMIUM_UNSAFE_PORTS = new Set([
  6000,
  6566,
  6665,
  6666,
  6667,
  6668,
  6669,
  6697,
  10080,
])

function sleep(ms) {
  return new Promise((resolveSleep) => globalThis.setTimeout(resolveSleep, ms))
}

function uniquePort(base) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const port = base + Math.floor(Math.random() * 1000)
    if (!CHROMIUM_UNSAFE_PORTS.has(port)) return port
  }
  throw new Error(`Unable to choose a Chromium-safe port from base ${base}`)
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

async function waitForJson(url, timeoutMs) {
  const startedAt = Date.now()
  let lastError = null
  while (Date.now() - startedAt < timeoutMs) {
    try {
      return await fetchJson(url)
    } catch (error) {
      lastError = error
      await sleep(500)
    }
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError?.message || 'unknown error'}`)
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

async function waitForBridge(hostClient) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < APP_READY_TIMEOUT_MS) {
    const ready = await hostClient.evaluate('Boolean(window.__browserShellBenchmark && window.browserShell)')
    if (ready) return
    await sleep(250)
  }
  throw new Error('Radius test bridge did not become ready')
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
  const earlySchemes = [
    {
      scheme: 'radius',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]
  const env = {
    ...process.env,
    BROWSER_SHELL_USER_DATA_DIR: userDataDir,
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1',
    BSHELL_TEST_BRIDGE: '1',
    RADIUS_ELECTRON_EXEC_PATH: electronPath,
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--disable-features=CalculateNativeWinOcclusion',
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify(earlySchemes),
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Test',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    RADIUS_AUTH_BYPASS: process.env.RADIUS_AUTH_BYPASS || '1',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_radius_extension_popup',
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

  const child = spawn(discoverPnpmCommand(), ['dev'], {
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

async function stopRadius(app) {
  if (!app?.child?.pid) return
  try {
    process.kill(-app.child.pid, 'SIGTERM')
  } catch {
    try {
      app.child.kill('SIGTERM')
    } catch {
      // Already gone.
    }
  }
  await sleep(2000)
  if (app.child.killed) return
  try {
    process.kill(-app.child.pid, 'SIGKILL')
  } catch {
    try {
      app.child.kill('SIGKILL')
    } catch {
      // Already gone.
    }
  }
}

async function startFixtureServer() {
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (requestUrl.pathname === '/auth-start') {
      const redirectUri = requestUrl.searchParams.get('redirect_uri')
      if (!redirectUri) {
        response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        response.end('missing redirect_uri')
        return
      }
      const redirectUrl = new URL(redirectUri)
      redirectUrl.searchParams.set('code', 'radius-extension-popup')
      redirectUrl.searchParams.set('state', requestUrl.searchParams.get('state') || '')
      response.writeHead(302, { location: redirectUrl.toString() })
      response.end()
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<!doctype html><title>Radius Extension Capture Fixture</title><body>EMPTY PAGE</body>')
  })
  const port = uniquePort(55800)
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, '127.0.0.1', resolveListen)
  })
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  }
}

async function waitForAction(hostClient, tabId, extensionId) {
  const startedAt = Date.now()
  let lastActions = []
  while (Date.now() - startedAt < 20_000) {
    lastActions = await hostClient.evaluate(
      `window.browserShell.extensionActions.list(${JSON.stringify({ tabId })})`,
      { awaitPromise: true },
    )
    const action = lastActions?.actions?.find((candidate) => {
      return candidate.extensionId === extensionId && candidate.hasPopup
    })
    if (action) return action
    await sleep(250)
  }
  throw new Error(`Timed out waiting for extension action. Saw: ${JSON.stringify(lastActions)}`)
}

test('Radius extension popup can capture the active page end to end', { timeout: 180_000 }, async () => {
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-extension-popup-'))
  const cdpPort = uniquePort(48400)
  const vitePort = uniquePort(5380)
  const fixtureServer = await startFixtureServer()
  await seedAuthenticatedRadiusProfile(userDataDir, 'extension_popup')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null
  let popupClient = null
  const debugContext = {}

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      APP_READY_TIMEOUT_MS,
      'Radius host page',
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: fixtureServer.url,
        backgroundUrls: [],
        forceNewActive: true,
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    debugContext.openResult = openResult
    assert.equal(typeof openResult.activeTabId, 'number')

    const loaded = await hostClient.evaluate(
      `window.browserShell.extensions.load(${JSON.stringify({
        path: extensionFixturePath,
        allowTemporarySession: true,
        persist: false,
      })})`,
      { awaitPromise: true },
    )
    debugContext.loaded = loaded
    assert.equal(typeof loaded.id, 'string')

    const action = await waitForAction(hostClient, openResult.activeTabId, loaded.id)
    debugContext.action = action
    assert.equal(typeof action.tabId, 'number')
    assert.equal(action.popupSurface.ownerTabId, action.tabId)
    assert.equal(action.popupSurface.ownerWindowId, action.windowId)

    const commands = await hostClient.evaluate(
      `window.browserShell.extensions.getCommands(${JSON.stringify({ tabId: action.tabId })})`,
      { awaitPromise: true },
    )
    debugContext.commands = commands
    const captureCommand = commands.find((command) => {
      return command.extensionId === loaded.id && command.commandName === 'capture-full'
    })
    assert.equal(captureCommand?.tabId, action.tabId)
    assert.equal(captureCommand?.windowId, action.windowId)
    assert.equal(captureCommand?.accelerator, 'Alt+Shift+E')

    const commandResponse = await hostClient.evaluate(
      `window.browserShell.extensions.executeCommand(${JSON.stringify({
        extensionId: loaded.id,
        commandName: 'capture-full',
        tabId: action.tabId,
      })})`,
      { awaitPromise: true },
    )
    debugContext.commandResponse = commandResponse
    assert.equal(commandResponse.action, 'command')
    assert.equal(commandResponse.commandName, 'capture-full')
    assert.equal(commandResponse.tabId, action.tabId)
    assert.equal(commandResponse.windowId, action.windowId)
    await sleep(500)

    await hostClient.evaluate(`
      (() => {
        window.__extensionPopupClosedEvents = [];
        window.__extensionPopupClosedUnsubscribe?.();
        window.__extensionPopupClosedUnsubscribe = window.browserShell.extensionActions.onPopupClosed((event) => {
          window.__extensionPopupClosedEvents.push(event);
        });
        return true;
      })()
    `)

    const executeResponse = await hostClient.evaluate(
      `window.browserShell.extensionActions.execute(${JSON.stringify({
        extensionId: loaded.id,
        tabId: action.tabId,
      })})`,
      { awaitPromise: true },
    )
    debugContext.executeResponse = executeResponse
    assert.equal(executeResponse.success, true, executeResponse.error || 'extension action failed')
    const invocation = executeResponse.result
    assert.equal(invocation.action, 'popup')
    assert.equal(invocation.tabId, action.tabId)
    assert.equal(invocation.popupSurface.ownerTabId, invocation.tabId)
    assert.equal(invocation.popupSurface.ownerWindowId, invocation.windowId)

    const popupUrl = invocation.popupUrl
    const popupResponse = await hostClient.evaluate(
      `window.browserShell.extensionActions.showPopup(${JSON.stringify({
        extensionId: invocation.extensionId,
        extensionName: invocation.extensionName,
        type: invocation.type,
        tabId: invocation.tabId,
        windowId: invocation.windowId,
        popupUrl,
        popupSurface: invocation.popupSurface,
        anchorRect: { x: 120, y: 80, width: 32, height: 32 },
        width: invocation.popupSurface.defaultWidth,
        height: invocation.popupSurface.defaultHeight,
        autoSize: false,
      })})`,
      { awaitPromise: true },
    )
    debugContext.popupResponse = popupResponse
    assert.deepEqual(popupResponse, { success: true })

    const popupTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url === popupUrl,
      30_000,
      'extension popup page',
    )
    popupClient = new CdpClient(popupTarget.webSocketDebuggerUrl)
    await popupClient.send('Runtime.enable')
    const probe = await popupClient.evaluate(`
      Promise.race([
        window.__captureProbe,
        new Promise((resolve) => {
          setTimeout(() => resolve({
            ok: false,
            timeout: true,
          }), 15_000)
        }),
      ])
    `, { awaitPromise: true })
    debugContext.probe = probe

    assert.deepEqual(probe.ok, true, probe.error || 'capture probe failed')
    assert.equal(probe.tabs.length, 1)
    assert.deepEqual(probe.tabs[0], {
      id: invocation.tabId,
      windowId: invocation.windowId,
      active: true,
      url: fixtureServer.url,
    })
    assert.equal(probe.frames[0].frameId, 0)
    assert.equal(probe.frames[0].url, fixtureServer.url)
    assert.equal(probe.scripting.href, fixtureServer.url)
    assert.match(probe.scripting.bodyText, /EMPTY PAGE/)
    assert.deepEqual(probe.setIcon, { ok: true })
    assert.equal(probe.identity.apiType, 'function')
    assert.match(probe.identity.redirectUrl, /^https:\/\/[a-z]{32}\.chromiumapp\.org\/provider_cb$/)
    assert.deepEqual(probe.dom, {
      apiType: 'function',
      closedRootText: 'closed shadow content',
      hostShadowRootVisible: false,
    })
    assert.deepEqual(probe.lastCommand, {
      commandName: 'capture-full',
      tabId: invocation.tabId,
      windowId: invocation.windowId,
      url: fixtureServer.url,
    })
    assert.equal(probe.debuggerEvaluation.href, fixtureServer.url)
    assert.match(probe.debuggerEvaluation.bodyText, /EMPTY PAGE/)
    assert.doesNotMatch(app.output().stderr, /Bad extension message action\.setIcon/)
    assert.doesNotMatch(app.output().stderr, /VALIDATION_ERROR_ILLEGAL_MEMORY_RANGE/)
  } catch (error) {
    try {
      if (hostClient) {
        debugContext.popupClosedEvents = await hostClient.evaluate(
          'window.__extensionPopupClosedEvents || []',
        )
      }
    } catch (closedEventsError) {
      debugContext.popupClosedEventsError =
        closedEventsError instanceof Error ? closedEventsError.message : String(closedEventsError)
    }
    try {
      debugContext.cdpTargets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`)
    } catch (targetsError) {
      debugContext.cdpTargetsError =
        targetsError instanceof Error ? targetsError.message : String(targetsError)
    }
    const output = app.output()
    throw new Error(`${error.stack || error.message}

Debug context:
${JSON.stringify(debugContext, null, 2)}

Radius stdout:
${output.stdout.slice(-8000)}

Radius stderr:
${output.stderr.slice(-16000)}`)
  } finally {
    popupClient?.close()
    hostClient?.close()
    await stopRadius(app)
    await fixtureServer.close()
    await rm(userDataDir, { recursive: true, force: true })
  }
})
