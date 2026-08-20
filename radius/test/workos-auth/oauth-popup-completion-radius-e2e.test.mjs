/* global process */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const radiusRoot = join(repoRoot, 'radius')
const APP_READY_TIMEOUT_MS = 180_000
const COMMAND_TIMEOUT_MS = 30_000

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
    if (localPath) return resolve(localPath)
  }
  throw new Error(`Unable to discover local Electron path:\n${make.stderr || make.stdout}`)
}

function discoverPnpmCommand() {
  const candidates = [process.env.PNPM, '/opt/homebrew/bin/pnpm', 'pnpm'].filter(Boolean)
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (probe.status === 0) return candidate
  }
  return 'pnpm'
}

async function findAvailablePort() {
  const server = createNetServer()
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = address && typeof address !== 'string' ? address.port : null
  await new Promise((resolveClose) => server.close(resolveClose))
  if (!port) throw new Error('Could not allocate an available port')
  return port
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

async function createAuthBackend() {
  const exchangeRequests = []
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/api/auth/workos/exchange') {
      response.writeHead(404)
      response.end('not found')
      return
    }

    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      try {
        exchangeRequests.push(JSON.parse(body))
      } catch {
        response.writeHead(400)
        response.end('invalid json')
        return
      }

      const sessionId = 'sess_oauth_popup_completion_e2e'
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'application/json',
      })
      response.end(JSON.stringify({
        accessToken: fakeWorkOSAccessToken(sessionId),
        refreshToken: 'refresh_oauth_popup_completion_e2e',
        user: {
          id: 'user_oauth_popup_completion_e2e',
          email: 'oauth-popup-completion@example.test',
          emailVerified: true,
          firstName: 'OAuth',
          lastName: 'E2E',
        },
        authenticationMethod: 'GoogleOAuth',
      }))
    })
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('Auth backend did not expose a TCP port')
  }
  return {
    exchangeRequests,
    origin: `http://127.0.0.1:${address.port}`,
    server,
  }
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
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${label}. Saw: ${lastTargets.map((target) => target.url).join(', ')}`)
}

async function waitForValue(probe, predicate, label, timeoutMs = 30_000) {
  const startedAt = Date.now()
  let lastValue = null
  while (Date.now() - startedAt < timeoutMs) {
    lastValue = await probe()
    if (predicate(lastValue)) return lastValue
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(lastValue)}`)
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

function launchRadius({ authBackendOrigin, cdpPort, electronPath, userDataDir, vitePort }) {
  const displayBounds = [
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X,
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y,
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH,
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_HEIGHT,
  ]
  const hasDisplayBounds = displayBounds.every((value) => value !== undefined && Number.isFinite(Number(value)))
  const env = {
    ...process.env,
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1',
    BROWSER_SHELL_USER_DATA_DIR: userDataDir,
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--disable-features=CalculateNativeWinOcclusion',
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true,"supportFetchAPI":true,"corsEnabled":true}}]',
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    INSPECTOR_API_BASE_URL: authBackendOrigin,
    MAIN_VITE_INSPECTOR_API_BASE_URL: authBackendOrigin,
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_radius_oauth_popup_e2e',
    RADIUS_AUTH_BYPASS: '0',
    RADIUS_DEV_USE_MOCK_KEYCHAIN: '1',
    RADIUS_ELECTRON_EXEC_PATH: electronPath,
    RADIUS_WORKOS_AUTH_DEBUG: '1',
    VITE_DEV_PORT: String(vitePort),
    VITE_INSPECTOR_CHAT_BASE_URL: authBackendOrigin,
    npm_config_confirm_modules_purge: 'false',
    npm_config_minimum_release_age: '0',
    npm_config_minimumReleaseAge: '0',
    PNPM_CONFIG_CONFIRM_MODULES_PURGE: 'false',
    PNPM_CONFIG_MINIMUM_RELEASE_AGE: '0',
    PNPM_CONFIG_MINIMUMRELEASEAGE: '0',
  }
  if (hasDisplayBounds) {
    const [x, y, displayWidth, displayHeight] = displayBounds.map(Number)
    const width = Math.min(1280, displayWidth - 80)
    const height = Math.min(840, displayHeight - 80)
    env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS = `${Math.round(x + 40)},${Math.round(y + 40)},${Math.round(width)},${Math.round(height)}`
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  const child = spawn(discoverPnpmCommand(), ['dev'], {
    cwd: radiusRoot,
    detached: true,
    env,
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
  await sleep(2_000)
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

function stateFromUrl(rawUrl) {
  try {
    return new URL(rawUrl).searchParams.get('state')
  } catch {
    return null
  }
}

async function findAuthorizationState(popupClient, popupTarget) {
  return await waitForValue(async () => {
    const history = await popupClient.send('Page.getNavigationHistory')
    const urls = [popupTarget.url, ...(history.entries || []).map((entry) => entry.url)]
    for (const url of urls) {
      const state = stateFromUrl(url)
      if (state) return state
    }
    return null
  }, Boolean, 'OAuth authorization state')
}

test('successful OAuth completion destroys the isolated popup before mounting signed-in Radius', {
  skip: process.platform !== 'darwin' ? 'macOS Radius runtime required' : false,
  timeout: 240_000,
}, async (t) => {
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-oauth-popup-e2e-'))
  const authBackend = await createAuthBackend()
  const cdpPort = await findAvailablePort()
  const vitePort = await findAvailablePort()
  const app = launchRadius({
    authBackendOrigin: authBackend.origin,
    cdpPort,
    electronPath,
    userDataDir,
    vitePort,
  })
  let hostClient = null
  let popupClient = null

  t.after(async () => {
    popupClient?.close()
    hostClient?.close()
    await stopRadius(app)
    await new Promise((resolveClose) => authBackend.server.close(resolveClose))
    await rm(userDataDir, {
      force: true,
      maxRetries: 10,
      recursive: true,
      retryDelay: 200,
    })
  })

  try {
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      APP_READY_TIMEOUT_MS,
      'Radius renderer',
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await waitForValue(
      () => hostClient.evaluate('Boolean(window.browserShell?.auth?.signIn)'),
      Boolean,
      'WorkOS auth preload API',
      APP_READY_TIMEOUT_MS,
    )

    await hostClient.evaluate(`(() => {
      window.__oauthPopupE2eResult = null;
      window.__oauthPopupE2eError = null;
      void window.browserShell.auth.signIn({ provider: 'GoogleOAuth' }).then(
        (result) => { window.__oauthPopupE2eResult = result; },
        (error) => { window.__oauthPopupE2eError = String(error?.stack || error); },
      );
      return true;
    })()`)

    const popupTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page'
        && target.id !== hostTarget.id
        && !target.url.startsWith('devtools://'),
      30_000,
      'isolated OAuth popup',
    )
    popupClient = new CdpClient(popupTarget.webSocketDebuggerUrl)
    const state = await findAuthorizationState(popupClient, popupTarget)
    const callbackUrl = `radius-workos-auth://callback?code=radius-e2e-code&state=${encodeURIComponent(state)}`

    try {
      await popupClient.evaluate(`location.assign(${JSON.stringify(callbackUrl)})`)
    } catch {
      // The popup target may disappear before CDP receives its response.
    }

    const signInResult = await waitForValue(
      () => hostClient.evaluate(`({
        result: window.__oauthPopupE2eResult,
        error: window.__oauthPopupE2eError,
      })`),
      (value) => Boolean(value?.result || value?.error),
      'OAuth sign-in result',
    )
    assert.equal(signInResult.error, null)
    assert.equal(signInResult.result?.success, true, JSON.stringify(signInResult.result))
    assert.equal(signInResult.result?.session?.authenticated, true)

    const session = await hostClient.evaluate('window.browserShell.auth.getSession()', { awaitPromise: true })
    assert.equal(session.authenticated, true)
    assert.equal(session.user?.email, 'oauth-popup-completion@example.test')
    assert.equal(authBackend.exchangeRequests.length, 1)
    assert.equal(authBackend.exchangeRequests[0]?.code, 'radius-e2e-code')
    assert.equal(authBackend.exchangeRequests[0]?.expectedAuthenticationMethod, 'GoogleOAuth')

    await waitForValue(async () => {
      const targets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`)
      return targets.some((target) => target.id === popupTarget.id)
    }, (popupPresent) => popupPresent === false, 'OAuth popup teardown')

    await sleep(3_000)
    assert.equal(app.child.exitCode, null, 'Radius exited after the OAuth callback completed')
    assert.equal(app.child.signalCode, null, 'Radius was terminated after the OAuth callback completed')
  } catch (error) {
    const output = app.output()
    throw new Error(
      `${error instanceof Error ? error.stack || error.message : String(error)}\n\n`
      + `--- Radius stdout ---\n${output.stdout.slice(-20_000)}\n`
      + `--- Radius stderr ---\n${output.stderr.slice(-20_000)}`,
    )
  }
})
