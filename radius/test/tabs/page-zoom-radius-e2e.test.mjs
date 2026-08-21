/* global process */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const radiusRoot = join(repoRoot, 'radius')
const APP_READY_TIMEOUT_MS = 120_000
const COMMAND_TIMEOUT_MS = 20_000

function sleep(ms) {
  return new Promise((resolveSleep) => globalThis.setTimeout(resolveSleep, ms))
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

function launchRadius({ electronPath, userDataDir, cdpPort, vitePort }) {
  const env = {
    ...process.env,
    BROWSER_SHELL_USER_DATA_DIR: userDataDir,
    BSHELL_TEST_BRIDGE: '1',
    RADIUS_ELECTRON_EXEC_PATH: electronPath,
    RADIUS_SHORTCUT_DEBUG: '1',
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--disable-features=CalculateNativeWinOcclusion',
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true,"supportFetchAPI":true,"corsEnabled":true}}]',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Test',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_RADIUS_SHORTCUT_DEBUG: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_radius_page_zoom',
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

  const pnpmCommand = discoverPnpmCommand()
  const child = spawn(pnpmCommand, ['dev'], {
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

async function waitForBridge(hostClient) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < APP_READY_TIMEOUT_MS) {
    const ready = await hostClient.evaluate('Boolean(window.__browserShellBenchmark && window.browserShell)')
    if (ready) return
    await sleep(250)
  }
  throw new Error('Radius test bridge did not become ready')
}

async function collectPageDiagnostics(hostClient, script, pageTimeoutMs = 5_000) {
  return await hostClient.evaluate(
    `window.__browserShellBenchmark.collectPageDiagnostics(${JSON.stringify({
      script,
      pageVisibleOnly: false,
      limit: 20,
      pageTimeoutMs,
    })})`,
    { awaitPromise: true },
  )
}

async function collectGuestDiagnostics(hostClient, tabId, script, pageTimeoutMs = 5_000) {
  const results = await collectPageDiagnostics(hostClient, script, pageTimeoutMs)
  const result = Array.isArray(results)
    ? results.find((candidate) => Number(candidate.tabId) === Number(tabId))
    : null
  if (!result) {
    throw new Error(`Missing page diagnostics for tab ${tabId}: ${JSON.stringify(results)}`)
  }
  if (result.error) {
    throw new Error(`Page diagnostics failed for tab ${tabId}: ${result.error}`)
  }
  return result.diagnostics
}

async function readGuestZoom(hostClient, tabId) {
  return await collectGuestDiagnostics(
    hostClient,
    tabId,
    `(() => ({
      devicePixelRatio: window.devicePixelRatio,
      innerWidth: window.innerWidth,
      visualViewportScale: window.visualViewport?.scale ?? null,
      href: location.href,
    }))()`,
  )
}

async function waitForGuestZoom(hostClient, tabId, predicate, label) {
  const startedAt = Date.now()
  let lastZoom = null
  while (Date.now() - startedAt < 5_000) {
    lastZoom = await readGuestZoom(hostClient, tabId)
    if (lastZoom && predicate(lastZoom)) {
      return lastZoom
    }
    await sleep(100)
  }
  throw new Error(`Timed out waiting for zoom ${label}; last=${JSON.stringify(lastZoom)}`)
}

async function dispatchHostWebsiteZoomKey(hostClient, accelerator) {
  await hostClient.evaluate(`(() => {
    window.dispatchEvent(new CustomEvent('browser-shell:website-keybinding', {
      detail: {
        accelerator: ${JSON.stringify(accelerator)},
        defaultPrevented: true,
      },
    }));
  })()`)
  await sleep(100)
}

if (process.platform !== 'darwin') {
  test('Radius page zoom fallback handles site-owned plus/minus key events', { skip: 'macOS local Electron smoke only' }, () => {})
} else {
  test('Radius page zoom fallback handles site-owned plus/minus key events', { timeout: 180_000 }, async () => {
    const electronPath = discoverElectronPath()
    const userDataDir = await mkdtemp(join(tmpdir(), 'radius-page-zoom-e2e-'))
    await seedAuthenticatedRadiusProfile(userDataDir, 'page_zoom')

    const pageServer = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Zoom Shortcut Probe</title>
    <style>
      body { font: 16px system-ui; margin: 40px; }
      main { width: 640px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Zoom Shortcut Probe</h1>
      <input id="probe-input" value="site owns shortcut">
    </main>
    <script>
      window.__zoomShortcutEvents = [];
      document.addEventListener('keydown', (event) => {
        if ((event.metaKey || event.ctrlKey) && ['+', '=', '-'].includes(event.key)) {
          window.__zoomShortcutEvents.push({
            key: event.key,
            shiftKey: event.shiftKey,
            defaultPreventedBefore: event.defaultPrevented,
          });
          event.preventDefault();
        }
      });
      document.querySelector('#probe-input').focus();
    </script>
  </body>
</html>`)
    })
    await new Promise((resolveListen) => pageServer.listen(0, '127.0.0.1', resolveListen))
    const pagePort = pageServer.address().port

    const cdpPort = 24600 + Math.floor(Math.random() * 1000)
    const vitePort = 52600 + Math.floor(Math.random() * 1000)
    const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
    let hostClient = null

    try {
      const hostTarget = await waitForTarget(
        cdpPort,
        (target) => target.type === 'page' && (
          String(target.url).includes(`127.0.0.1:${vitePort}`) ||
          String(target.url).includes(`localhost:${vitePort}`)
        ),
        APP_READY_TIMEOUT_MS,
        'Radius host target',
      )
      hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
      await waitForBridge(hostClient)

      const activeUrl = `http://127.0.0.1:${pagePort}/`
      const opened = await hostClient.evaluate(
        `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
          activeUrl,
          backgroundUrls: [],
          timeoutMs: 30_000,
        })})`,
        { awaitPromise: true },
      )
      const tabId = opened.activeTabId
      assert.equal(typeof tabId, 'number', 'test page should open in an active tab')

      await collectGuestDiagnostics(
        hostClient,
        tabId,
        `(() => ({ readyState: document.readyState, title: document.title, hasProbe: Boolean(document.querySelector('#probe-input')) }))()`,
      )
      const initialZoom = await waitForGuestZoom(
        hostClient,
        tabId,
        (zoom) => Number.isFinite(zoom.devicePixelRatio)
          && zoom.devicePixelRatio > 0
          && Math.abs((zoom.visualViewportScale ?? 1) - 1) < 0.001,
        'to expose the native baseline',
      )

      await dispatchHostWebsiteZoomKey(hostClient, 'Command+Shift+Plus')
      const afterPlus = await waitForGuestZoom(
        hostClient,
        tabId,
        (zoom) => zoom.devicePixelRatio > initialZoom.devicePixelRatio + 0.05,
        'in after Command+Shift+Plus',
      )

      await dispatchHostWebsiteZoomKey(hostClient, 'Command+-')
      const afterMinus = await waitForGuestZoom(
        hostClient,
        tabId,
        (zoom) => zoom.devicePixelRatio < afterPlus.devicePixelRatio - 0.05,
        'out after Command+Minus',
      )

      await dispatchHostWebsiteZoomKey(hostClient, 'Command+=')
      const afterEqual = await waitForGuestZoom(
        hostClient,
        tabId,
        (zoom) => zoom.devicePixelRatio > afterMinus.devicePixelRatio + 0.05,
        'in after Command+Equal',
      )

      await dispatchHostWebsiteZoomKey(hostClient, 'Command+Shift+-')
      const afterShiftMinus = await waitForGuestZoom(
        hostClient,
        tabId,
        (zoom) => zoom.devicePixelRatio < afterEqual.devicePixelRatio - 0.05,
        'out after Command+Shift+Minus',
      )

      assert.ok(afterPlus.devicePixelRatio > 1, `plus should zoom in, got ${afterPlus.devicePixelRatio}`)
      assert.ok(afterMinus.devicePixelRatio < afterPlus.devicePixelRatio, `minus should zoom out, got ${afterMinus.devicePixelRatio}`)
      assert.ok(afterEqual.devicePixelRatio > afterMinus.devicePixelRatio, `equal should zoom in, got ${afterEqual.devicePixelRatio}`)
      assert.ok(afterShiftMinus.devicePixelRatio < afterEqual.devicePixelRatio, `shift-minus should zoom out, got ${afterShiftMinus.devicePixelRatio}`)
    } catch (error) {
      const output = app.output()
      error.message += `\n\n--- Radius stdout tail ---\n${output.stdout.slice(-12_000)}\n--- Radius stderr tail ---\n${output.stderr.slice(-12_000)}`
      throw error
    } finally {
      hostClient?.close()
      await stopRadius(app)
      await new Promise((resolveClose) => pageServer.close(resolveClose))
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
}
