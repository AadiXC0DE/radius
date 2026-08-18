/* global process */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const radiusRoot = join(repoRoot, 'radius')
const APP_READY_TIMEOUT_MS = 120_000
const COMMAND_TIMEOUT_MS = 45_000
const PIP_TRANSITION_TIMEOUT_MS = 15_000
const YOUTUBE_SHORTS_URL = process.env.RADIUS_PIP_YOUTUBE_SHORTS_URL
  || 'https://www.youtube.com/shorts/cOJnfJMxu2Y'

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

function discoverElectronEnvironment() {
  const make = spawnSync('make', ['radius-electron-env'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (make.status !== 0) {
    throw new Error(`Unable to discover local Electron lane:\n${make.stderr || make.stdout}`)
  }

  const parsed = parseMakeEnvOutput(make.stdout)
  const electronPath = process.env.RADIUS_ELECTRON_EXEC_PATH
    || process.env.LOCAL_ELECTRON_EXEC_PATH
    || process.env.ELECTRON_EXEC_PATH
    || parsed.get('LOCAL_ELECTRON_EXEC_PATH')
  const electronSrcRoot = process.env.LOCAL_ELECTRON_SRC_ROOT
    || parsed.get('LOCAL_ELECTRON_SRC_ROOT')
  if (!electronPath || !electronSrcRoot) {
    throw new Error(`Incomplete local Electron lane discovery:\n${make.stdout}`)
  }
  return {
    electronPath: resolve(electronPath),
    electronSrcRoot: resolve(electronSrcRoot),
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

async function seedAuthenticatedRadiusProfile(userDataDir) {
  const now = Date.now()
  const sessionId = 'sess_picture_in_picture_e2e'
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
        refreshToken: 'refresh_picture_in_picture_e2e',
        user: {
          id: 'user_picture_in_picture_e2e',
          email: 'picture-in-picture-e2e@example.test',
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

function launchRadius({ electronPath, userDataDir, cdpPort, vitePort }) {
  const displayBounds = [
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X,
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y,
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH,
    process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_HEIGHT,
  ]
  const hasDisplayBounds = displayBounds.every((value) => value !== undefined && Number.isFinite(Number(value)))
  const env = {
    ...process.env,
    BROWSER_SHELL_USER_DATA_DIR: userDataDir,
    BSHELL_TEST_BRIDGE: '1',
    RADIUS_AUTH_BYPASS: '1',
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1',
    RADIUS_ELECTRON_EXEC_PATH: electronPath,
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--autoplay-policy=no-user-gesture-required',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--ignore-certificate-errors',
      '--disable-features=CalculateNativeWinOcclusion',
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true,"supportFetchAPI":true,"corsEnabled":true}}]',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_radius_picture_in_picture',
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

async function waitForValue(probe, predicate, label, timeoutMs = PIP_TRANSITION_TIMEOUT_MS) {
  const startedAt = Date.now()
  let lastValue = null
  while (Date.now() - startedAt < timeoutMs) {
    lastValue = await probe()
    if (predicate(lastValue)) return lastValue
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(lastValue)}`)
}

function fixtureHtml({ mediaUrl, mode }) {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Radius PiP ${mode} probe</title>
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #111; color: white; }
      body { display: grid; place-items: center; font: 16px system-ui; }
      video { width: min(80vw, 960px); max-height: 80vh; background: black; }
    </style>
  </head>
  <body>
    <video id="video" autoplay playsinline loop></video>
    <script>
      const mode = ${JSON.stringify(mode)};
      const video = document.querySelector('#video');
      window.__pipProbe = {
        mode,
        ready: false,
        error: null,
        events: [],
        handlerCalls: 0,
        handlerVisibilityStates: [],
        requestResolved: 0,
      };
      for (const eventName of ['playing', 'enterpictureinpicture', 'leavepictureinpicture']) {
        video.addEventListener(eventName, () => {
          window.__pipProbe.events.push({ eventName, at: performance.now() });
        });
      }

      async function enterDocumentPictureInPicture() {
        window.__pipProbe.handlerCalls += 1;
        window.__pipProbe.handlerVisibilityStates.push(document.visibilityState);
        // Match conferencing sites such as Google Meet: an automatic request
        // dispatched before the page is actually hidden is ignored.
        if (document.visibilityState !== 'hidden') return;
        const pipWindow = await window.documentPictureInPicture.requestWindow({
          width: 480,
          height: 360,
        });
        window.__pipProbe.requestResolved += 1;
        pipWindow.document.body.style.cssText = 'margin:0;background:#111;display:grid;place-items:center';
        const pipVideo = pipWindow.document.createElement('video');
        pipVideo.autoplay = true;
        pipVideo.muted = true;
        pipVideo.playsInline = true;
        pipVideo.srcObject = video.srcObject;
        pipVideo.style.cssText = 'width:100%;height:100%;object-fit:cover';
        pipWindow.document.body.append(pipVideo);
        await pipVideo.play();
        pipWindow.addEventListener('pagehide', () => {
          window.__pipProbe.events.push({ eventName: 'document-pip-pagehide', at: performance.now() });
        }, { once: true });
      }

      async function start() {
        if (mode === 'meeting-document') {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
          video.srcObject = stream;
          video.muted = true;
        } else {
          video.src = ${JSON.stringify(mediaUrl)};
          video.muted = false;
          video.volume = 0.01;
        }
        if (mode === 'meeting-document') {
          if (!('documentPictureInPicture' in window)) {
            throw new Error('Document Picture-in-Picture API is unavailable');
          }
          navigator.mediaSession.setActionHandler(
            'enterpictureinpicture',
            enterDocumentPictureInPicture,
          );
        }
        await video.play();
        window.__pipProbe.ready = true;
      }

      start().catch((error) => {
        window.__pipProbe.error = String(error?.stack || error);
      });
    </script>
  </body>
</html>`
}

async function createFixtureServer({ fixtureDir, mediaPath }) {
  const keyPath = join(fixtureDir, 'localhost-key.pem')
  const certificatePath = join(fixtureDir, 'localhost-certificate.pem')
  const certificate = spawnSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout', keyPath,
    '-out', certificatePath,
    '-days', '1',
    '-subj', '/CN=127.0.0.1',
  ], { encoding: 'utf8' })
  if (certificate.status !== 0) {
    throw new Error(`Unable to create HTTPS fixture certificate: ${certificate.stderr || certificate.stdout}`)
  }

  const mediaStat = await stat(mediaPath)
  const server = createServer({
    key: await readFile(keyPath),
    cert: await readFile(certificatePath),
  }, (request, response) => {
    const requestUrl = new URL(request.url || '/', 'https://127.0.0.1')
    if (requestUrl.pathname === '/video.html' || requestUrl.pathname === '/meeting.html') {
      const mode = requestUrl.pathname === '/meeting.html' ? 'meeting-document' : 'video'
      const host = request.headers.host || '127.0.0.1'
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'text/html; charset=utf-8',
      })
      response.end(fixtureHtml({ mediaUrl: `https://${host}/bear.webm`, mode }))
      return
    }

    if (requestUrl.pathname === '/bear.webm') {
      const rangeMatch = /^bytes=(\d+)-(\d*)$/.exec(String(request.headers.range || ''))
      const start = rangeMatch ? Number(rangeMatch[1]) : 0
      const requestedEnd = rangeMatch?.[2] ? Number(rangeMatch[2]) : mediaStat.size - 1
      const end = Math.min(requestedEnd, mediaStat.size - 1)
      if (start < 0 || start > end || start >= mediaStat.size) {
        response.writeHead(416, { 'content-range': `bytes */${mediaStat.size}` })
        response.end()
        return
      }
      const headers = {
        'accept-ranges': 'bytes',
        'content-length': String(end - start + 1),
        'content-type': 'video/webm',
      }
      if (rangeMatch) headers['content-range'] = `bytes ${start}-${end}/${mediaStat.size}`
      response.writeHead(rangeMatch ? 206 : 200, headers)
      createReadStream(mediaPath, { start, end }).pipe(response)
      return
    }

    response.writeHead(404)
    response.end('not found')
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('HTTPS fixture server did not expose a TCP port')
  }
  return {
    server,
    origin: `https://127.0.0.1:${address.port}`,
  }
}

async function readPiPState(hostClient, tabId) {
  return await collectGuestDiagnostics(hostClient, tabId, `(() => {
    const documentPipWindow = 'documentPictureInPicture' in window
      ? window.documentPictureInPicture.window
      : null;
    const hasDocumentPictureInPicture = Boolean(documentPipWindow && !documentPipWindow.closed);
    return {
      href: location.href,
      title: document.title,
      ready: window.__pipProbe?.ready === true,
      error: window.__pipProbe?.error ?? null,
      paused: document.querySelector('video')?.paused ?? null,
      hasVideoPictureInPicture: document.pictureInPictureElement !== null,
      hasDocumentPictureInPicture,
      hasPictureInPicture: document.pictureInPictureElement !== null || hasDocumentPictureInPicture,
      documentPipHasFocus: hasDocumentPictureInPicture
        ? documentPipWindow.document.hasFocus()
        : false,
      pictureInPictureElementId: document.pictureInPictureElement?.id ?? null,
      handlerCalls: window.__pipProbe?.handlerCalls ?? 0,
      handlerVisibilityStates: window.__pipProbe?.handlerVisibilityStates ?? [],
      requestResolved: window.__pipProbe?.requestResolved ?? 0,
      events: window.__pipProbe?.events ?? [],
    };
  })()`)
}

async function readYouTubeState(hostClient, tabId) {
  return await collectGuestDiagnostics(hostClient, tabId, `(async () => {
    const videos = [...document.querySelectorAll('video')];
    const video = videos.find((candidate) => !candidate.paused) ?? videos[0] ?? null;
    if (video && video.paused) {
      video.muted = true;
      try { await video.play(); } catch {}
    }
    return {
      href: location.href,
      title: document.title,
      documentVisibility: document.visibilityState,
      documentHasFocus: document.hasFocus(),
      ready: Boolean(video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA),
      paused: video?.paused ?? null,
      readyState: video?.readyState ?? null,
      videoCount: videos.length,
      hasPictureInPicture: document.pictureInPictureElement !== null,
      pictureInPictureElementId: document.pictureInPictureElement?.id ?? null,
      bodyText: document.body?.innerText?.slice(0, 500) ?? '',
    };
  })()`)
}

async function openFixture(hostClient, fixtureUrl) {
  const opened = await hostClient.evaluate(
    `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
      activeUrl: fixtureUrl,
      backgroundUrls: [],
      timeoutMs: 30_000,
    })})`,
    { awaitPromise: true },
  )
  assert.equal(typeof opened.activeTabId, 'number', `fixture did not open: ${JSON.stringify(opened)}`)
  const tabId = opened.activeTabId
  await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.ready === true && state.paused === false && !state.error,
    `fixture ${fixtureUrl} to start playing`,
  )
  return tabId
}

async function openYouTubeShort(hostClient) {
  const opened = await hostClient.evaluate(
    `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
      activeUrl: YOUTUBE_SHORTS_URL,
      backgroundUrls: [],
      timeoutMs: 30_000,
    })})`,
    { awaitPromise: true },
  )
  assert.equal(typeof opened.activeTabId, 'number', `YouTube Short did not open: ${JSON.stringify(opened)}`)
  const tabId = opened.activeTabId
  await waitForValue(
    () => readYouTubeState(hostClient, tabId),
    (state) => state?.ready === true && state.paused === false,
    `YouTube Short ${YOUTUBE_SHORTS_URL} to start playing`,
    30_000,
  )
  return tabId
}

async function exerciseWindowBlurDoesNotEnter(hostClient, tabId, label, readState = readPiPState) {
  const privateWindow = await hostClient.evaluate(
    'window.browserShell.openPrivateWindow({ show: true })',
    { awaitPromise: true },
  )
  assert.equal(privateWindow?.opened, true, `${label}: private Radius window failed to open`)

  await waitForValue(
    () => hostClient.evaluate('document.hasFocus()'),
    (focused) => focused === false,
    `${label}: main Radius window to lose focus`,
  )
  await sleep(1_500)
  const blurredState = await readState(hostClient, tabId)
  assert.equal(
    blurredState.hasPictureInPicture,
    false,
    `${label}: window blur alone must not be treated as a hidden tab`,
  )

  await hostClient.evaluate('window.browserShell.closePrivateWindows()', { awaitPromise: true })
  await waitForValue(
    () => hostClient.evaluate('window.browserShell.focusBrowserShellWindowForTest()', { awaitPromise: true }),
    (focused) => focused === true,
    `${label}: owner Radius window to regain focus`,
  )
  return blurredState
}

async function exerciseTabReturn(hostClient, tabId, label, readState) {
  const opened = await hostClient.evaluate(
    `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
      backgroundUrls: ['about:blank#pip-e2e-background'],
      timeoutMs: 10_000,
    })})`,
    { awaitPromise: true },
  )
  const backgroundTabId = opened.backgroundTabIds?.[0]
  assert.equal(typeof backgroundTabId, 'number', `${label}: background tab did not open`)

  await hostClient.evaluate(
    `window.__browserShellBenchmark.focusTab(${JSON.stringify(backgroundTabId)})`,
    { awaitPromise: true },
  )
  const entered = await waitForValue(
    () => readState(hostClient, tabId),
    (state) => state?.hasPictureInPicture === true,
    `${label}: automatic picture-in-picture entry after leaving the tab`,
  )

  await hostClient.evaluate(
    `window.__browserShellBenchmark.focusTab(${JSON.stringify(tabId)})`,
    { awaitPromise: true },
  )
  const exited = await waitForValue(
    () => readState(hostClient, tabId),
    (state) => state?.hasPictureInPicture === false,
    `${label}: picture-in-picture exit after returning to the tab`,
  )
  return { entered, exited }
}

async function exerciseDocumentMeetingLifecycle(hostClient, tabId) {
  const opened = await hostClient.evaluate(
    `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
      backgroundUrls: ['about:blank#document-pip-background'],
      timeoutMs: 10_000,
    })})`,
    { awaitPromise: true },
  )
  const backgroundTabId = opened.backgroundTabIds?.[0]
  assert.equal(typeof backgroundTabId, 'number', 'meeting: background tab did not open')
  assert.equal(
    await hostClient.evaluate('window.browserShell.focusBrowserShellWindowForTest()', { awaitPromise: true }),
    true,
    'meeting: owner window must start focused',
  )

  const leaveMeeting = async () => {
    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusTab(${JSON.stringify(backgroundTabId)})`,
      { awaitPromise: true },
    )
  }
  const returnToMeeting = async () => {
    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusTab(${JSON.stringify(tabId)})`,
      { awaitPromise: true },
    )
  }

  await leaveMeeting()
  const firstEntry = await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.hasDocumentPictureInPicture === true
      && state.handlerCalls === 1
      && state.requestResolved === 1,
    'meeting: first automatic Document PiP entry',
  )
  assert.equal(firstEntry.documentPipHasFocus, false, 'automatic Document PiP must not steal focus')
  assert.deepEqual(firstEntry.handlerVisibilityStates, ['hidden'])
  assert.equal(
    await hostClient.evaluate('window.browserShell.isBrowserShellWindowFocusedForTest()', { awaitPromise: true }),
    true,
    'Radius owner window should remain focused',
  )

  await returnToMeeting()
  await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.hasDocumentPictureInPicture === false,
    'meeting: first Document PiP return',
  )
  await sleep(350)

  await leaveMeeting()
  const secondEntry = await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.hasDocumentPictureInPicture === true
      && state.handlerCalls === 2
      && state.requestResolved === 2,
    'meeting: second automatic Document PiP entry',
  )
  assert.equal(secondEntry.documentPipHasFocus, false, 'second automatic entry must remain inactive')

  await collectGuestDiagnostics(hostClient, tabId, `(() => {
    if ('documentPictureInPicture' in window && window.documentPictureInPicture.window) {
      window.documentPictureInPicture.window.close();
    }
    return true;
  })()`)
  await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.hasDocumentPictureInPicture === false,
    'meeting: user dismissal to close Document PiP',
  )
  await sleep(1_000)
  const dismissedState = await readPiPState(hostClient, tabId)
  assert.equal(dismissedState.handlerCalls, 2, 'dismissed PiP must not immediately re-enter while hidden')

  await returnToMeeting()
  await sleep(350)
  await leaveMeeting()
  const thirdEntry = await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.hasDocumentPictureInPicture === true
      && state.handlerCalls === 3
      && state.requestResolved === 3,
    'meeting: re-entry after returning to the tab resets dismissal',
  )
  assert.equal(thirdEntry.documentPipHasFocus, false)

  await returnToMeeting()
  const finalState = await waitForValue(
    () => readPiPState(hostClient, tabId),
    (state) => state?.hasDocumentPictureInPicture === false,
    'meeting: final Document PiP return',
  )
  return { firstEntry, secondEntry, dismissedState, thirdEntry, finalState }
}

if (process.platform !== 'darwin') {
  test('actual Radius validates video, YouTube Shorts, and meeting Document PiP lifecycles', { skip: 'macOS local Electron smoke only' }, () => {})
} else {
  test('actual Radius validates video, YouTube Shorts, and meeting Document PiP lifecycles', { timeout: 240_000 }, async () => {
    const { electronPath, electronSrcRoot } = discoverElectronEnvironment()
    const userDataDir = await mkdtemp(join(tmpdir(), 'radius-picture-in-picture-e2e-user-data-'))
    const fixtureDir = await mkdtemp(join(tmpdir(), 'radius-picture-in-picture-e2e-fixtures-'))
    await seedAuthenticatedRadiusProfile(userDataDir)

    const fixtureServer = await createFixtureServer({
      fixtureDir,
      mediaPath: join(electronSrcRoot, 'media', 'test', 'data', 'bear.webm'),
    })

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

      const videoTabId = await openFixture(hostClient, `${fixtureServer.origin}/video.html`)
      const videoTabResult = await exerciseTabReturn(hostClient, videoTabId, 'video', readPiPState)
      assert.equal(videoTabResult.entered.hasVideoPictureInPicture, true)
      assert.equal(videoTabResult.exited.hasPictureInPicture, false)
      await exerciseWindowBlurDoesNotEnter(hostClient, videoTabId, 'video')

      const meetingTabId = await openFixture(hostClient, `${fixtureServer.origin}/meeting.html`)
      const meetingResult = await exerciseDocumentMeetingLifecycle(hostClient, meetingTabId)
      assert.equal(meetingResult.firstEntry.hasDocumentPictureInPicture, true)
      assert.equal(meetingResult.finalState.hasPictureInPicture, false)

      const youtubeTabId = await openYouTubeShort(hostClient)
      const youtubeTabResult = await exerciseTabReturn(
        hostClient,
        youtubeTabId,
        'YouTube Shorts tab return',
        readYouTubeState,
      )
      assert.equal(youtubeTabResult.entered.hasPictureInPicture, true)
      assert.equal(youtubeTabResult.exited.hasPictureInPicture, false)
    } catch (error) {
      const output = app.output()
      error.message += `\n\n--- Radius stdout tail ---\n${output.stdout.slice(-16_000)}\n--- Radius stderr tail ---\n${output.stderr.slice(-16_000)}`
      throw error
    } finally {
      try {
        await hostClient?.evaluate('window.browserShell.closePrivateWindows()', { awaitPromise: true })
      } catch {
        // Best effort.
      }
      hostClient?.close()
      await stopRadius(app)
      await new Promise((resolveClose) => fixtureServer.server.close(resolveClose))
      await rm(userDataDir, { recursive: true, force: true })
      await rm(fixtureDir, { recursive: true, force: true })
    }
  })
}
