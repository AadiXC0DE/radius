/* global process */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
const NATIVE_FILE_PATHS_TYPE = 'application/x-radius-native-file-paths'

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
    const localPath = parseMakeEnvOutput(make.stdout).get('LOCAL_ELECTRON_EXEC_PATH')
    if (localPath) return localPath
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

async function fetchJson(url) {
  const response = await globalThis.fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return await response.json()
}

async function waitForTarget(cdpPort, predicate, timeoutMs, label) {
  const startedAt = Date.now()
  let lastTargets = []
  while (Date.now() - startedAt < timeoutMs) {
    try {
      lastTargets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`)
      const target = lastTargets.find(predicate)
      if (target?.webSocketDebuggerUrl) return target
    } catch {
      // CDP may still be starting.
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
    if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)))
    else pending.resolve(message.result ?? {})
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
    base64UrlJson({ exp: Math.floor(Date.now() / 1000) + 3600, sid: sessionId }),
    'signature',
  ].join('.')
}

async function seedAuthenticatedRadiusProfile(userDataDir) {
  const now = Date.now()
  const sessionId = 'sess_terminal_drop_e2e'
  await writeFile(
    join(userDataDir, 'native-nux-startup-state.json'),
    JSON.stringify({ version: 1, startedAtMs: now - 10_000, completedAtMs: now - 9_000 }),
    'utf8',
  )
  await writeFile(
    join(userDataDir, 'workos-auth-session.json'),
    JSON.stringify({
      session: {
        accessToken: fakeWorkOSAccessToken(sessionId),
        refreshToken: 'refresh_terminal_drop_e2e',
        user: {
          id: 'user_terminal_drop_e2e',
          email: 'terminal-drop-e2e@example.test',
          firstName: 'Radius',
          lastName: 'E2E',
        },
        sessionId,
        expiresAt: now + 3600_000,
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
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--disable-features=CalculateNativeWinOcclusion',
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true,"supportFetchAPI":true,"corsEnabled":true}}]',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_radius_terminal_drop',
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
  return { child, output: () => ({ stdout, stderr }) }
}

async function stopRadius(app) {
  if (!app?.child?.pid) return
  try {
    process.kill(-app.child.pid, 'SIGTERM')
  } catch {
    try {
      app.child.kill('SIGTERM')
    } catch {
      return
    }
  }
  await sleep(2_000)
  try {
    process.kill(-app.child.pid, 'SIGKILL')
  } catch {
    // Already stopped.
  }
}

async function waitForBridge(hostClient) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < APP_READY_TIMEOUT_MS) {
    if (await hostClient.evaluate('Boolean(window.__browserShellBenchmark && window.browserShell)')) return
    await sleep(250)
  }
  throw new Error('Radius test bridge did not become ready')
}

async function collectGuestDiagnostics(hostClient, tabId, script, pageTimeoutMs = 5_000) {
  const results = await hostClient.evaluate(
    `window.__browserShellBenchmark.collectPageDiagnostics(${JSON.stringify({
      script,
      pageVisibleOnly: false,
      limit: 20,
      pageTimeoutMs,
    })})`,
    { awaitPromise: true },
  )
  const result = Array.isArray(results)
    ? results.find((candidate) => Number(candidate.tabId) === Number(tabId))
    : null
  if (!result) throw new Error(`Missing page diagnostics for tab ${tabId}: ${JSON.stringify(results)}`)
  if (result.error) throw new Error(`Page diagnostics failed for tab ${tabId}: ${result.error}`)
  return result.diagnostics
}

async function waitForGuest(hostClient, tabId, script, predicate, label, timeoutMs = 10_000) {
  const startedAt = Date.now()
  let last = null
  while (Date.now() - startedAt < timeoutMs) {
    last = await collectGuestDiagnostics(hostClient, tabId, script)
    if (predicate(last)) return last
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(last)}`)
}

if (process.platform !== 'darwin') {
  test('Radius terminal consumes trusted native file-drop paths', { skip: 'macOS local Electron smoke only' }, () => {})
} else {
  test('Radius terminal consumes trusted native file-drop paths', { timeout: 180_000 }, async () => {
    const electronPath = discoverElectronPath()
    const userDataDir = await mkdtemp(join(tmpdir(), 'radius-terminal-drop-e2e-'))
    await seedAuthenticatedRadiusProfile(userDataDir)
    const cdpPort = 25600 + Math.floor(Math.random() * 1000)
    const vitePort = 53600 + Math.floor(Math.random() * 1000)
    const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
    let hostClient = null

    try {
      const hostTarget = await waitForTarget(
        cdpPort,
        (target) => target.type === 'page' && (
          String(target.url).includes(`127.0.0.1:${vitePort}`)
          || String(target.url).includes(`localhost:${vitePort}`)
        ),
        APP_READY_TIMEOUT_MS,
        'Radius host target',
      )
      hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
      await waitForBridge(hostClient)

      const terminalUrl = new URL('radius://terminal/')
      terminalUrl.searchParams.set('scopeId', 'terminal-drop-e2e')
      terminalUrl.searchParams.set('conversationId', 'terminal-drop-e2e')
      terminalUrl.searchParams.set('terminalInstanceId', 'terminal-drop-e2e')
      terminalUrl.searchParams.set('allowHomeDirectory', '1')
      const opened = await hostClient.evaluate(
        `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
          activeUrl: terminalUrl.toString(),
          backgroundUrls: [],
          timeoutMs: 30_000,
        })})`,
        { awaitPromise: true },
      )
      const tabId = opened.activeTabId
      assert.equal(typeof tabId, 'number', 'terminal page should open in an active tab')

      await waitForGuest(
        hostClient,
        tabId,
        `(() => ({
          href: location.href,
          readyState: document.readyState,
          hasTerminal: Boolean(document.querySelector('.xterm-screen')),
        }))()`,
        (diagnostics) => diagnostics?.readyState === 'complete' && diagnostics.hasTerminal === true,
        'terminal surface readiness',
      )

      const nativePath = '/tmp/radius-terminal-drop-e2e.png'
      const dispatch = await collectGuestDiagnostics(
        hostClient,
        tabId,
        `(() => {
          const target = document.querySelector('.xterm-screen');
          if (!target) return { success: false, reason: 'missing-target' };
          const transfer = new DataTransfer();
          transfer.items.add(new File(['terminal-drop-e2e'], 'radius-terminal-drop-e2e.png', { type: 'image/png' }));
          transfer.setData(${JSON.stringify(NATIVE_FILE_PATHS_TYPE)}, ${JSON.stringify(JSON.stringify([nativePath]))});
          const events = [];
          for (const type of ['dragenter', 'dragover', 'drop']) {
            const event = new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            });
            target.dispatchEvent(event);
            events.push({ type, defaultPrevented: event.defaultPrevented });
          }
          return {
            success: true,
            events,
            types: Array.from(transfer.types),
            nativePayload: transfer.getData(${JSON.stringify(NATIVE_FILE_PATHS_TYPE)}),
          };
        })()`,
      )
      assert.equal(dispatch.success, true, JSON.stringify(dispatch))
      assert.equal(dispatch.events.at(-1)?.defaultPrevented, true, 'terminal should own the drop')
      assert.equal(dispatch.nativePayload, JSON.stringify([nativePath]))

      const rendered = await waitForGuest(
        hostClient,
        tabId,
        `(() => ({
          text: document.querySelector('.xterm-rows')?.textContent ?? '',
        }))()`,
        (diagnostics) => diagnostics?.text?.includes('radius-terminal-drop-e2e.png'),
        'dropped path to reach xterm input',
      )
      assert.match(rendered.text, /radius-terminal-drop-e2e\.png/)
    } catch (error) {
      const output = app.output()
      throw new Error(`${error instanceof Error ? error.stack || error.message : String(error)}\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`)
    } finally {
      hostClient?.close()
      await stopRadius(app)
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
}
