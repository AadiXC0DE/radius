/* global console, process */

// Block Autoplay regression guard for real Radius tabs. Before electron#196 the
// site setting was applied to the window chrome and never to a tab, so any page
// could start sound without a click. This drives an actual Radius window: a tab
// the user has not touched must refuse audible playback, and one real click
// must unlock it.

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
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
const COMMAND_TIMEOUT_MS = 45_000
// Optional: a real autoplaying page to check in addition to the local fixture.
const LIVE_URL = process.env.RADIUS_BLOCK_AUTOPLAY_E2E_LIVE_URL || ''

function sleep(ms) {
  return new Promise((resolveSleep) => globalThis.setTimeout(resolveSleep, ms))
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
  const match = /^LOCAL_ELECTRON_EXEC_PATH=(.*)$/m.exec(make.stdout || '')
  if (make.status === 0 && match?.[1]) return match[1].trim()
  throw new Error(`Unable to discover local Electron path:\n${make.stderr || make.stdout}`)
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
    this.injectedScriptIds = []
    this.opened = new Promise((resolveOpened, rejectOpened) => {
      this.ws = new WebSocket(wsUrl)
      this.ws.once('open', resolveOpened)
      this.ws.once('error', rejectOpened)
      this.ws.on('message', (data) => this.handleMessage(data))
      this.ws.on('close', () => {
        for (const pending of this.pending.values()) pending.reject(new Error('Radius CDP connection closed'))
        this.pending.clear()
      })
    })
  }

  handleMessage(data) {
    let message
    try {
      message = JSON.parse(String(data))
    } catch {
      return
    }
    // Scripts with no URL are injected ones: evaluated by the browser chrome,
    // an extension or this test, not loaded by the page.
    if (message.method === 'Debugger.scriptParsed' && !message.params?.url) {
      this.injectedScriptIds.push(message.params.scriptId)
    }
    const pending = message.id ? this.pending.get(message.id) : null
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

  // `userGesture` defaults to false on purpose: a page script that runs with a
  // synthetic gesture would itself satisfy the policy under test.
  async evaluate(expression, { awaitPromise = false, userGesture = false } = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture,
    })
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description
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

async function seedAuthenticatedRadiusProfile(userDataDir) {
  const now = Date.now()
  await writeFile(
    join(userDataDir, 'native-nux-startup-state.json'),
    JSON.stringify({ version: 1, startedAtMs: now - 10_000, completedAtMs: now - 9_000 }),
    'utf8',
  )
  await writeFile(
    join(userDataDir, 'workos-auth-session.json'),
    JSON.stringify({
      session: {
        accessToken: [
          base64UrlJson({ alg: 'none', typ: 'JWT' }),
          base64UrlJson({ exp: Math.floor(now / 1000) + 60 * 60, sid: 'sess_block_autoplay' }),
          'signature',
        ].join('.'),
        refreshToken: 'refresh_block_autoplay',
        user: { id: 'user_block_autoplay', email: 'block-autoplay@example.test', firstName: 'Radius', lastName: 'E2E' },
        sessionId: 'sess_block_autoplay',
        expiresAt: now + 60 * 60 * 1000,
      },
      pkce: null,
    }),
    'utf8',
  )
}

function discoverPnpmCommand() {
  for (const candidate of [process.env.PNPM, '/opt/homebrew/bin/pnpm', 'pnpm'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    if (probe.status === 0) return candidate
  }
  return 'pnpm'
}

function launchRadius({ electronPath, userDataDir, cdpPort, vitePort }) {
  // No --autoplay-policy here: the profile's default setting is what is tested.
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
    RADIUS_ELECTRON_EXEC_PATH: electronPath,
    ELECTRON_EXEC_PATH: electronPath,
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify(electronArgs),
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    RADIUS_AUTH_BYPASS: process.env.RADIUS_AUTH_BYPASS || '1',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_block_autoplay',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    INSPECTOR_API_BASE_URL: 'http://localhost:3090',
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  const prebuiltAppDir = process.env.RADIUS_PREBUILT_APP_DIR
  if (prebuiltAppDir && !existsSync(join(prebuiltAppDir, 'out/main/main.js'))) {
    throw new Error('Prebuilt Radius testing requires a built main entry')
  }
  const child = prebuiltAppDir
    ? spawn(electronPath, [resolve(prebuiltAppDir), ...electronArgs], {
        cwd: resolve(prebuiltAppDir), env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn(discoverPnpmCommand(), ['dev'], {
        cwd: radiusRoot, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  return { child, output: () => ({ stdout, stderr }) }
}

async function stopRadius(app) {
  if (!app?.child?.pid) return
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    try {
      process.kill(-app.child.pid, signal)
    } catch {
      try {
        app.child.kill(signal)
      } catch {
        // Already gone.
      }
    }
    if (signal === 'SIGTERM') await sleep(2_000)
  }
}

async function waitForBridge(hostClient) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < APP_READY_TIMEOUT_MS) {
    const ready = await hostClient.evaluate('Boolean(window.__browserShellBenchmark?.openTabSet)')
    if (ready) return
    await sleep(250)
  }
  throw new Error('Radius test bridge did not become ready')
}

// Half a second of a quiet 440 Hz tone, 16-bit mono PCM.
function toneWav() {
  const sampleRate = 8_000
  const samples = sampleRate / 2
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples * 2, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index += 1) {
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 600), 44 + index * 2)
  }
  return buffer
}

async function createFixtureServer() {
  const tone = toneWav()
  const server = createServer((request, response) => {
    if (request.url === '/tone.wav') {
      response.writeHead(200, { 'content-type': 'audio/wav', 'content-length': tone.length })
      response.end(tone)
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<!doctype html><title>Block Autoplay</title><body style="margin:0;height:100vh">Block Autoplay fixture</body>')
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  return { server, origin: `http://127.0.0.1:${server.address().port}` }
}

const PROBE_MARKER = '/* radius-block-autoplay-probe */'

// What a page can do on its own: start an <audio> element and a Web Audio
// context. Media element playback can be held back for a never-shown frame, so
// a hidden tab is only asserted on refusal.
const AUTOPLAY_PROBE = `${PROBE_MARKER}(async () => {
  const media = document.createElement('audio')
  media.src = '/tone.wav'
  media.volume = 0.01
  document.documentElement.append(media)
  const play = await Promise.race([
    media.play().then(() => 'played', (error) => error.name),
    new Promise((resolve) => setTimeout(() => resolve('pending'), 3000)),
  ])
  media.pause()
  media.remove()
  const context = new AudioContext()
  const deadline = Date.now() + 1000
  while (context.state !== 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const audioContext = context.state
  await context.close().catch(() => undefined)
  return { play, audioContext, activated: navigator.userActivation.hasBeenActive }
})()`

// A background tab can be frozen, so its timers and promise callbacks may never
// run. This asks the same question without waiting on the page.
const BACKGROUND_PROBE = `${PROBE_MARKER}(() => {
  const context = new AudioContext()
  const audioContext = context.state
  context.close().catch(() => undefined)
  return { audioContext, activated: navigator.userActivation.hasBeenActive }
})()`

const AUDIBLE_MEDIA_PROBE = `${PROBE_MARKER}(() => {
  const media = [...document.querySelectorAll('video, audio')]
  return {
    activated: navigator.userActivation.hasBeenActive,
    total: media.length,
    audible: media.filter((element) => !element.paused && !element.muted && element.volume > 0).length,
  }
})()`

async function connectToTab(cdpPort, url) {
  const target = await waitForTarget(
    cdpPort,
    (candidate) => candidate.type === 'page' && String(candidate.url).startsWith(url),
    30_000,
    `tab ${url}`,
  )
  const client = new CdpClient(target.webSocketDebuggerUrl)
  await client.send('Debugger.enable')
  return client
}

// Anything the browser itself ran in the page. A script executed with a
// synthetic user gesture activates the page, which defeats Block Autoplay, so a
// failure names the scripts that were injected.
async function describeInjectedScripts(tabClient) {
  const sources = []
  for (const scriptId of tabClient.injectedScriptIds.slice(0, 40)) {
    try {
      const { scriptSource } = await tabClient.send('Debugger.getScriptSource', { scriptId })
      if (!scriptSource || scriptSource.startsWith(PROBE_MARKER)) continue
      sources.push(scriptSource.replace(/\s+/g, ' ').slice(0, 160))
    } catch {
      // The script was collected.
    }
  }
  return `scripts injected into the page (${sources.length}):\n${sources.map((source) => `  - ${source}`).join('\n')}`
}

async function assertUntouched(tabClient, label) {
  const activated = await tabClient.evaluate(`${PROBE_MARKER}navigator.userActivation.hasBeenActive`)
  if (activated) {
    await sleep(1_500)
    assert.fail(`${label} was given user activation without any user input; ${await describeInjectedScripts(tabClient)}`)
  }
}

async function clickPage(tabClient) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await tabClient.send('Input.dispatchMouseEvent', { type, x: 80, y: 80, button: 'left', clickCount: 1 })
  }
  const startedAt = Date.now()
  while (Date.now() - startedAt < 5_000) {
    if (await tabClient.evaluate('navigator.userActivation.hasBeenActive')) return
    await sleep(100)
  }
  throw new Error('A real click did not activate the page')
}

async function openTabs(hostClient, request) {
  const opened = await hostClient.evaluate(
    `window.__browserShellBenchmark.openTabSet(${JSON.stringify({ forceNewActive: true, ...request })})`,
    { awaitPromise: true, userGesture: true },
  )
  assert.equal(typeof opened?.activeTabId, 'number', `tabs did not open: ${JSON.stringify(opened)}`)
  return opened
}

// Launches a real Radius window on a fresh, signed-in profile and hands the
// body a CDP client for the window chrome.
async function withRadius(body) {
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-block-autoplay-e2e-user-data-'))
  await seedAuthenticatedRadiusProfile(userDataDir)
  const fixture = await createFixtureServer()
  const cdpPort = 26600 + Math.floor(Math.random() * 1000)
  const vitePort = 54600 + Math.floor(Math.random() * 1000)
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  const clients = []
  const connect = async (url) => {
    const client = await connectToTab(cdpPort, url)
    clients.push(client)
    return client
  }

  try {
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => isRadiusHostTarget(target, { vitePort, prebuiltAppDir: process.env.RADIUS_PREBUILT_APP_DIR }),
      APP_READY_TIMEOUT_MS,
      'Radius host target',
    )
    const hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    clients.push(hostClient)
    await waitForBridge(hostClient)
    await body({ hostClient, fixture, connect })
  } catch (error) {
    const output = app.output()
    error.message += `\n\n--- Radius stdout tail ---\n${output.stdout.slice(-8_000)}\n--- Radius stderr tail ---\n${output.stderr.slice(-8_000)}`
    throw error
  } finally {
    for (const client of clients) client.close()
    await stopRadius(app)
    await new Promise((resolveClose) => fixture.server.close(resolveClose))
    await rm(userDataDir, { recursive: true, force: true })
  }
}

const FIXTURE_TEST = 'Radius tabs cannot start sound before the user interacts with them'
const LIVE_TEST = 'A real autoplaying page stays silent in an untouched Radius tab'
const skip = process.platform !== 'darwin' ? 'macOS local Electron smoke only' : false

test(FIXTURE_TEST, { skip, timeout: 300_000 }, async () => {
  await withRadius(async ({ hostClient, fixture, connect }) => {
    const activeUrl = `${fixture.origin}/active`
    const backgroundUrl = `${fixture.origin}/background`
    const opened = await openTabs(hostClient, { activeUrl, backgroundUrls: [backgroundUrl], timeoutMs: 30_000 })
    const backgroundTabId = opened.backgroundTabIds?.[0]
    assert.equal(typeof backgroundTabId, 'number', `background tab did not open: ${JSON.stringify(opened)}`)
    const activeTab = await connect(activeUrl)
    const backgroundTab = await connect(backgroundUrl)
    const blocked = { play: 'NotAllowedError', audioContext: 'suspended', activated: false }

    await assertUntouched(activeTab, 'the foreground tab')
    await assertUntouched(backgroundTab, 'the background tab')
    assert.deepEqual(
      await activeTab.evaluate(AUTOPLAY_PROBE, { awaitPromise: true }),
      blocked,
      'an untouched foreground tab must not start sound',
    )
    assert.deepEqual(
      await backgroundTab.evaluate(BACKGROUND_PROBE),
      { audioContext: 'suspended', activated: false },
      'an untouched background tab must not start sound',
    )

    await clickPage(activeTab)
    assert.deepEqual(
      await activeTab.evaluate(AUTOPLAY_PROBE, { awaitPromise: true }),
      { play: 'played', audioContext: 'running', activated: true },
      'one real click must unlock playback in that tab',
    )

    // A click in one tab must not unlock another, and neither does merely
    // switching to it: bringing a tab to the front is not using the page.
    assert.deepEqual(
      await backgroundTab.evaluate(BACKGROUND_PROBE),
      { audioContext: 'suspended', activated: false },
      'a click in one tab must not unlock another',
    )
    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusTab(${JSON.stringify(backgroundTabId)})`,
      { awaitPromise: true, userGesture: true },
    )
    await sleep(1_000)
    assert.deepEqual(
      await backgroundTab.evaluate(AUTOPLAY_PROBE, { awaitPromise: true }),
      blocked,
      'switching to a tab must not let it start sound',
    )
  })
})

test(LIVE_TEST, { skip: skip || (LIVE_URL ? false : 'set RADIUS_BLOCK_AUTOPLAY_E2E_LIVE_URL to run'), timeout: 300_000 }, async () => {
  await withRadius(async ({ hostClient, connect }) => {
    await openTabs(hostClient, { activeUrl: LIVE_URL, backgroundUrls: [], timeoutMs: 45_000 })
    const liveTab = await connect(new globalThis.URL(LIVE_URL).origin)
    // Give the page time to try. Sites retry autoplay for several seconds.
    let state = null
    for (let attempt = 0; attempt < 15; attempt += 1) {
      await sleep(1_000)
      state = await liveTab.evaluate(AUDIBLE_MEDIA_PROBE)
      if (state.audible > 0) break
    }
    console.log(JSON.stringify({ checkpoint: 'Block Autoplay live page', url: LIVE_URL, ...state }))
    if (state.activated) {
      assert.fail(`the live page was given user activation without any user input; ${await describeInjectedScripts(liveTab)}`)
    }
    assert.ok(state.total > 0, `live page has no media element to judge: ${JSON.stringify(state)}`)
    assert.equal(state.audible, 0, `live page started audible media on its own: ${JSON.stringify(state)}`)
  })
})
