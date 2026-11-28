/* global process */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'
import { macosEventPostingAccess } from '../helpers/macos-event-posting.mjs'

// Every test here drives the real pointer/keyboard with posted CGEvents.
const nativeInputSkip = macosEventPostingAccess().allowed ? false : macosEventPostingAccess().reason

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const radiusRoot = join(repoRoot, 'radius')
const DEFAULT_APP_READY_TIMEOUT_MS = 120_000
const DEFAULT_COMMAND_TIMEOUT_MS = 20_000
const LIVE_GOOGLE_SEARCH_TEXT = 'alpha drag selection text'
const LIVE_GOOGLE_SEARCH_URL = 'https://www.google.com/webhp?igu=1&hl=en'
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
let nativeMouseHelperPromise = null
let nativeDragHelperPromise = null
let nativeTextHelperPromise = null

function sleep(ms) {
  return new Promise((resolveSleep) => globalThis.setTimeout(resolveSleep, ms))
}

async function nativeMouseHelperPath() {
  if (process.platform !== 'darwin') {
    throw new Error('Native split-click e2e requires macOS')
  }
  if (!nativeMouseHelperPromise) {
    nativeMouseHelperPromise = (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'radius-native-click-helper-'))
      const sourcePath = join(dir, 'native-click.m')
      const binaryPath = join(dir, 'native-click')
      await writeFile(sourcePath, `
#import <ApplicationServices/ApplicationServices.h>
#import <stdlib.h>
#import <unistd.h>

static void PostMouse(CGEventSourceRef source, CGEventType type, CGPoint point, int clickState) {
  CGEventRef event = CGEventCreateMouseEvent(source, type, point, kCGMouseButtonLeft);
  if (!event) exit(3);
  CGEventSetIntegerValueField(event, kCGMouseEventClickState, clickState);
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
}

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  CGPoint point = CGPointMake(strtod(argv[1], NULL), strtod(argv[2], NULL));
  CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  if (!source) return 4;
  PostMouse(source, kCGEventMouseMoved, point, 0);
  usleep(80000);
  PostMouse(source, kCGEventLeftMouseDown, point, 1);
  usleep(50000);
  PostMouse(source, kCGEventLeftMouseUp, point, 1);
  CFRelease(source);
  return 0;
}
`, 'utf8')
      const compile = spawnSync('/usr/bin/clang', [
        '-framework',
        'ApplicationServices',
        sourcePath,
        '-o',
        binaryPath,
      ], {
        encoding: 'utf8',
      })
      if (compile.status !== 0) {
        throw new Error(`Failed to compile native click helper:\n${compile.stdout}\n${compile.stderr}`)
      }
      return binaryPath
    })()
  }
  return await nativeMouseHelperPromise
}

async function nativeDragHelperPath() {
  if (process.platform !== 'darwin') {
    throw new Error('Native split-drag e2e requires macOS')
  }
  if (!nativeDragHelperPromise) {
    nativeDragHelperPromise = (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'radius-native-drag-helper-'))
      const sourcePath = join(dir, 'native-drag.m')
      const binaryPath = join(dir, 'native-drag')
      await writeFile(sourcePath, `
#import <ApplicationServices/ApplicationServices.h>
#import <stdlib.h>
#import <unistd.h>

static void PostMouse(CGEventSourceRef source, CGEventType type, CGPoint point, int clickState) {
  CGEventRef event = CGEventCreateMouseEvent(source, type, point, kCGMouseButtonLeft);
  if (!event) exit(3);
  CGEventSetIntegerValueField(event, kCGMouseEventClickState, clickState);
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
}

int main(int argc, char** argv) {
  if (argc < 5) return 2;
  CGPoint start = CGPointMake(strtod(argv[1], NULL), strtod(argv[2], NULL));
  CGPoint end = CGPointMake(strtod(argv[3], NULL), strtod(argv[4], NULL));
  int steps = argc >= 6 ? atoi(argv[5]) : 18;
  if (steps < 1) steps = 1;
  CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  if (!source) return 4;
  PostMouse(source, kCGEventMouseMoved, start, 0);
  usleep(80000);
  PostMouse(source, kCGEventLeftMouseDown, start, 1);
  usleep(50000);
  for (int step = 1; step <= steps; ++step) {
    double ratio = (double)step / (double)steps;
    CGPoint point = CGPointMake(
      start.x + (end.x - start.x) * ratio,
      start.y + (end.y - start.y) * ratio);
    PostMouse(source, kCGEventLeftMouseDragged, point, 0);
    usleep(16000);
  }
  usleep(50000);
  PostMouse(source, kCGEventLeftMouseUp, end, 0);
  CFRelease(source);
  return 0;
}
`, 'utf8')
      const compile = spawnSync('/usr/bin/clang', [
        '-framework',
        'ApplicationServices',
        sourcePath,
        '-o',
        binaryPath,
      ], {
        encoding: 'utf8',
      })
      if (compile.status !== 0) {
        throw new Error(`Failed to compile native drag helper:\n${compile.stdout}\n${compile.stderr}`)
      }
      return binaryPath
    })()
  }
  return await nativeDragHelperPromise
}

async function nativeTextHelperPath() {
  if (process.platform !== 'darwin') {
    throw new Error('Native text e2e requires macOS')
  }
  if (!nativeTextHelperPromise) {
    nativeTextHelperPromise = (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'radius-native-text-helper-'))
      const sourcePath = join(dir, 'native-text.m')
      const binaryPath = join(dir, 'native-text')
      await writeFile(sourcePath, `
#import <ApplicationServices/ApplicationServices.h>
#import <ctype.h>
#import <stdlib.h>
#import <string.h>
#import <unistd.h>

static CGKeyCode KeyCodeForChar(char c) {
  switch (tolower(c)) {
    case 'a': return 0;
    case 's': return 1;
    case 'd': return 2;
    case 'f': return 3;
    case 'h': return 4;
    case 'g': return 5;
    case 'z': return 6;
    case 'x': return 7;
    case 'c': return 8;
    case 'v': return 9;
    case 'b': return 11;
    case 'q': return 12;
    case 'w': return 13;
    case 'e': return 14;
    case 'r': return 15;
    case 'y': return 16;
    case 't': return 17;
    case 'o': return 31;
    case 'u': return 32;
    case 'i': return 34;
    case 'p': return 35;
    case 'l': return 37;
    case 'j': return 38;
    case 'k': return 40;
    case 'n': return 45;
    case 'm': return 46;
    case ' ': return 49;
    default: return UINT16_MAX;
  }
}

static void PostKey(CGEventSourceRef source, CGKeyCode keyCode, bool down) {
  CGEventRef event = CGEventCreateKeyboardEvent(source, keyCode, down);
  if (!event) exit(3);
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
}

int main(int argc, char** argv) {
  if (argc < 2) return 2;
  CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  if (!source) return 4;
  const char* text = argv[1];
  for (size_t i = 0; i < strlen(text); ++i) {
    CGKeyCode keyCode = KeyCodeForChar(text[i]);
    if (keyCode == UINT16_MAX) continue;
    PostKey(source, keyCode, true);
    usleep(12000);
    PostKey(source, keyCode, false);
    usleep(18000);
  }
  CFRelease(source);
  return 0;
}
`, 'utf8')
      const compile = spawnSync('/usr/bin/clang', [
        '-framework',
        'ApplicationServices',
        sourcePath,
        '-o',
        binaryPath,
      ], {
        encoding: 'utf8',
      })
      if (compile.status !== 0) {
        throw new Error(`Failed to compile native text helper:\n${compile.stdout}\n${compile.stderr}`)
      }
      return binaryPath
    })()
  }
  return await nativeTextHelperPromise
}

function uniquePort(base) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const port = base + Math.floor(Math.random() * 1000)
    if (!CHROMIUM_UNSAFE_PORTS.has(port)) return port
  }
  throw new Error(`Unable to choose a Chromium-safe port from base ${base}`)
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

async function waitForTarget(cdpPort, predicate, timeoutMs) {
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
  throw new Error(`Timed out waiting for Radius host target. Saw: ${lastTargets.map((target) => target.url).join(', ')}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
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
      }, DEFAULT_COMMAND_TIMEOUT_MS)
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
    // Reject every in-flight command so its timeout timer is cleared, then
    // drop the socket without waiting for a close handshake the dead peer
    // will never answer.
    for (const [id, pending] of this.pending) {
      this.pending.delete(id)
      pending.reject(new Error('CDP client closed'))
    }
    try {
      this.ws.terminate()
    } catch {
      // Best effort.
    }
  }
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
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true,"supportFetchAPI":true,"corsEnabled":true}}]',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Test',
    VITE_DEV_PORT: String(vitePort),
    // These checks read the React shell's <contentview> elements and sidebar
    // rows, which the default AppKit shell does not render; the test bridge
    // lets a launch pick the React shell instead.
    VITE_RADIUS_NATIVE_SHELL: '0',
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_radius_split_dropdown',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    INSPECTOR_ANTHROPIC_BASE_URL: 'http://localhost:3090/api/anthropic/v1',
    INSPECTOR_CEREBRAS_BASE_URL: 'http://localhost:3090/api/cerebras/v1',
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  const child = spawn('pnpm', ['dev'], {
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

function signalRadiusGroup(child, signal) {
  try {
    process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // Already gone.
    }
  }
}

async function waitForChildExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return true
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

// Stop the whole `pnpm dev` process group and, whatever happens, let this node
// process exit afterwards. Two things used to keep a failed test file alive
// forever: `child.killed` only reflects `child.kill()`, never the group signal,
// so the SIGKILL fallback was skipped while the app lingered; and the child's
// stdout/stderr pipes stay open for as long as ANY descendant (a Vite server,
// a codex daemon, an Electron helper) keeps the far end, which is an active
// handle the test runner waits on. Wait for exit with a bound, escalate to
// SIGKILL, then destroy the pipes and unref the child so nothing we spawned can
// hold the runner hostage.
async function stopRadius(app) {
  const child = app?.child
  if (!child?.pid) return
  try {
    signalRadiusGroup(child, 'SIGTERM')
    if (!(await waitForChildExit(child, 8000))) {
      signalRadiusGroup(child, 'SIGKILL')
      await waitForChildExit(child, 4000)
    }
  } finally {
    for (const stream of [child.stdout, child.stderr]) {
      try {
        stream?.removeAllListeners('data')
        stream?.destroy()
      } catch {
        // Best effort.
      }
    }
    try {
      child.unref()
    } catch {
      // Best effort.
    }
  }
}

// Electron may still be flushing its profile (Cache, GPUCache, Local State)
// for a moment after the process group is gone; retry instead of failing the
// test on ENOTEMPTY/EBUSY during teardown.
async function removeUserDataDir(path) {
  await rm(path, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 250,
  })
}

async function waitForBridge(hostClient) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < DEFAULT_APP_READY_TIMEOUT_MS) {
    const ready = await hostClient.evaluate('Boolean(window.__browserShellBenchmark)')
    if (ready) return
    await sleep(250)
  }
  throw new Error('Radius benchmark bridge did not become ready')
}

async function waitForContentViewBindings(hostClient, tabIds, timeoutMs) {
  const expectedTabIds = tabIds.map(Number).filter(Number.isFinite)
  const startedAt = Date.now()
  let lastBindings = []
  while (Date.now() - startedAt < timeoutMs) {
    lastBindings = await hostClient.evaluate(`(() => {
      return Array.from(document.querySelectorAll('contentview')).map((candidate) => {
        let webContentsId = null;
        let boundWebContentsId = null;
        try { webContentsId = Number(candidate.getWebContentsId?.() ?? 0); } catch {}
        try { boundWebContentsId = Number(candidate.getBoundWebContentsId?.() ?? 0); } catch {}
        const rect = candidate.getBoundingClientRect();
        return {
          webContentsId,
          boundWebContentsId,
          className: candidate.className || '',
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          hasExecuteJavaScript: typeof candidate.executeJavaScript === 'function',
          hasFocusGuest: typeof candidate.focusGuest === 'function',
        };
      });
    })()`)
    const actualIds = new Set(
      lastBindings.flatMap((binding) => [
        Number(binding.webContentsId),
        Number(binding.boundWebContentsId),
      ]).filter((id) => Number.isFinite(id) && id > 0),
    )
    if (expectedTabIds.every((tabId) => actualIds.has(tabId))) return lastBindings
    await sleep(100)
  }
  throw new Error(`Timed out waiting for contentview bindings: expected ${expectedTabIds.join(', ')} saw ${JSON.stringify(lastBindings)}`)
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

async function waitForGuestSelector(hostClient, tabId, selector, timeoutMs) {
  const startedAt = Date.now()
  let lastState = null
  while (Date.now() - startedAt < timeoutMs) {
    lastState = await collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        return {
          href: location.href,
          readyState: document.readyState,
          hasBody: Boolean(document.body),
          selector: ${JSON.stringify(selector)},
          exists: Boolean(node),
          bodyText: (document.body?.textContent || '').trim().slice(0, 160),
        };
      })()`,
    )
    if (lastState?.exists) return lastState
    await sleep(100)
  }
  throw new Error(`Timed out waiting for guest selector ${selector} in tab ${tabId}: ${JSON.stringify(lastState)}`)
}

function hostContentViewRectScript(tabId) {
  return `(() => {
    const tabId = ${JSON.stringify(tabId)};
    const cv = Array.from(document.querySelectorAll('contentview')).find((candidate) => {
      try {
        return Number(candidate.getWebContentsId?.()) === tabId
          || Number(candidate.getBoundWebContentsId?.()) === tabId;
      } catch { return false; }
    });
    if (!cv) throw new Error('missing contentview for tab ' + tabId);
    const hostRect = cv.getBoundingClientRect();
    return {
      left: Math.round(hostRect.left),
      top: Math.round(hostRect.top),
      width: Math.round(hostRect.width),
      height: Math.round(hostRect.height),
    };
  })()`
}

async function guestPoint(hostClient, tabId, selector) {
  const [hostRect, guestRect] = await Promise.all([
    hostClient.evaluate(hostContentViewRectScript(tabId)),
    collectGuestDiagnostics(hostClient, tabId, `(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: (node.textContent || '').trim(),
        ariaExpanded: node.getAttribute('aria-expanded') || '',
      };
    })()`),
  ])
  if (!guestRect) throw new Error(`missing guest selector ${selector} in tab ${tabId}`)
  return {
    x: Math.round(hostRect.left + guestRect.left + guestRect.width / 2),
    y: Math.round(hostRect.top + guestRect.top + guestRect.height / 2),
    hostRect,
    guestRect,
  }
}

function readSelectionInputState(hostClient, tabId) {
  return collectGuestDiagnostics(
    hostClient,
    tabId,
    `(() => {
      const input = document.querySelector('#selection-input');
      return {
        activeElementId: document.activeElement?.id || '',
        events: window.__selectionInputEvents || [],
        selectionEnd: input?.selectionEnd ?? -1,
        selectionStart: input?.selectionStart ?? -1,
        selectedLength: input ? Math.abs(input.selectionEnd - input.selectionStart) : -1,
        value: input?.value || '',
      };
    })()`,
  )
}

function readGoogleSearchboxState(hostClient, tabId) {
  return collectGuestDiagnostics(
    hostClient,
    tabId,
    `(() => {
      const input = document.querySelector('#google-searchbox');
      return {
        activeElementId: document.activeElement?.id || '',
        events: window.__googleSearchboxEvents || [],
        selectionEnd: input?.selectionEnd ?? -1,
        selectionStart: input?.selectionStart ?? -1,
        selectedLength: input ? Math.abs(input.selectionEnd - input.selectionStart) : -1,
        value: input?.value || '',
      };
    })()`,
  )
}

function liveGoogleSearchboxScript(body) {
  return `(() => {
    const candidates = Array.from(document.querySelectorAll('textarea[name="q"], input[name="q"]'));
    const input = candidates.find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      const style = getComputedStyle(candidate);
      return !candidate.disabled
        && rect.width > 80
        && rect.height > 12
        && style.display !== 'none'
        && style.visibility !== 'hidden'
        && style.opacity !== '0';
    });
    ${body}
  })()`
}

async function waitForLiveGoogleSearchbox(hostClient, tabId, timeoutMs) {
  const startedAt = Date.now()
  let lastState = null
  while (Date.now() - startedAt < timeoutMs) {
    lastState = await collectGuestDiagnostics(
      hostClient,
      tabId,
      liveGoogleSearchboxScript(`
        const rect = input?.getBoundingClientRect();
        return {
          bodyText: (document.body?.textContent || '').trim().slice(0, 240),
          candidateCount: candidates.length,
          found: Boolean(input),
          href: location.href,
          pathname: location.pathname,
          readyState: document.readyState,
          rect: input && rect ? {
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          } : null,
          title: document.title,
        };
      `),
      10_000,
    )
    if (lastState?.pathname?.startsWith('/sorry')) {
      throw new Error(`Google redirected the live drag test to /sorry: ${JSON.stringify(lastState)}`)
    }
    if (lastState?.found) return lastState
    await sleep(250)
  }
  throw new Error(`Timed out waiting for live Google search box in tab ${tabId}: ${JSON.stringify(lastState)}`)
}

function prepareLiveGoogleSearchbox(hostClient, tabId, value) {
  return collectGuestDiagnostics(
    hostClient,
    tabId,
    liveGoogleSearchboxScript(`
      if (!input) return { found: false, href: location.href, candidateCount: candidates.length };
      window.__liveGoogleSearchboxEvents = [];
      const record = (type, event) => {
        window.__liveGoogleSearchboxEvents.push({
          activeTag: document.activeElement?.tagName || '',
          button: event && typeof event.button === 'number' ? event.button : null,
          buttons: event && typeof event.buttons === 'number' ? event.buttons : null,
          clientX: event && typeof event.clientX === 'number' ? event.clientX : null,
          clientY: event && typeof event.clientY === 'number' ? event.clientY : null,
          selectionEnd: input.selectionEnd,
          selectionStart: input.selectionStart,
          time: Math.round(performance.now()),
          type,
          value: input.value,
        });
      };
      for (const type of ['focus', 'mousedown', 'mousemove', 'mouseup', 'click', 'select']) {
        input.addEventListener(type, (event) => record(type, event), true);
      }
      document.addEventListener('selectionchange', (event) => record('selectionchange', event), true);
      const value = ${JSON.stringify(value)};
      const valueDescriptor = Object.getOwnPropertyDescriptor(
        input instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        'value',
      );
      if (valueDescriptor?.set) {
        valueDescriptor.set.call(input, value);
      } else {
        input.value = value;
      }
      input.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        data: value,
        inputType: 'insertText',
      }));
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      const rect = input.getBoundingClientRect();
      return {
        activeTag: document.activeElement?.tagName || '',
        found: true,
        href: location.href,
        rect: {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        selectionEnd: input.selectionEnd,
        selectionStart: input.selectionStart,
        value: input.value,
      };
    `),
  )
}

function readLiveGoogleSearchboxState(hostClient, tabId) {
  return collectGuestDiagnostics(
    hostClient,
    tabId,
    liveGoogleSearchboxScript(`
      return {
        activeName: document.activeElement?.getAttribute?.('name') || '',
        activeRole: document.activeElement?.getAttribute?.('role') || '',
        activeTag: document.activeElement?.tagName || '',
        candidateCount: candidates.length,
        events: window.__liveGoogleSearchboxEvents || [],
        found: Boolean(input),
        href: location.href,
        selectionEnd: input?.selectionEnd ?? -1,
        selectionStart: input?.selectionStart ?? -1,
        selectedLength: input ? Math.abs(input.selectionEnd - input.selectionStart) : -1,
        value: input?.value || '',
      };
    `),
  )
}

async function selectionInputDragPoints(hostClient, tabId) {
  const [hostRect, guestRect] = await Promise.all([
    hostClient.evaluate(hostContentViewRectScript(tabId)),
    collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const input = document.querySelector('#selection-input');
        if (!input) return null;
        const rect = input.getBoundingClientRect();
        return {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      })()`,
    ),
  ])
  assert.ok(guestRect, 'selection input should expose a guest rect')
  const y = Math.round(hostRect.top + guestRect.top + guestRect.height / 2)
  return {
    end: {
      x: Math.round(hostRect.left + guestRect.left + 18),
      y,
    },
    guestRect,
    hostRect,
    start: {
      x: Math.round(hostRect.left + Math.min(
        guestRect.left + guestRect.width - 18,
        hostRect.width - 18,
      )),
      y,
    },
  }
}

async function googleSearchboxDragPoints(hostClient, tabId) {
  const [hostRect, guestRect] = await Promise.all([
    hostClient.evaluate(hostContentViewRectScript(tabId)),
    collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const input = document.querySelector('#google-searchbox');
        if (!input) return null;
        const rect = input.getBoundingClientRect();
        return {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      })()`,
    ),
  ])
  assert.ok(guestRect, 'Google-like search box should expose a guest rect')
  const y = Math.round(hostRect.top + guestRect.top + guestRect.height / 2)
  return {
    end: {
      x: Math.round(hostRect.left + guestRect.left + 22),
      y,
    },
    guestRect,
    hostRect,
    start: {
      x: Math.round(hostRect.left + Math.min(
        guestRect.left + guestRect.width - 24,
        hostRect.width - 24,
      )),
      y,
    },
  }
}

async function liveGoogleSearchboxDragPoints(hostClient, tabId) {
  const [hostRect, guestRect] = await Promise.all([
    hostClient.evaluate(hostContentViewRectScript(tabId)),
    collectGuestDiagnostics(
      hostClient,
      tabId,
      liveGoogleSearchboxScript(`
        if (!input) return null;
        const rect = input.getBoundingClientRect();
        return {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      `),
    ),
  ])
  assert.ok(guestRect, 'live Google search box should expose a guest rect')
  const y = Math.round(hostRect.top + guestRect.top + guestRect.height / 2)
  return {
    end: {
      x: Math.round(hostRect.left + guestRect.left + 22),
      y,
    },
    guestRect,
    hostRect,
    start: {
      x: Math.round(hostRect.left + Math.min(
        guestRect.left + guestRect.width - 24,
        hostRect.width - 24,
      )),
      y,
    },
  }
}

async function liveGoogleSearchboxClickPoint(hostClient, tabId) {
  const [hostRect, guestRect] = await Promise.all([
    hostClient.evaluate(hostContentViewRectScript(tabId)),
    collectGuestDiagnostics(
      hostClient,
      tabId,
      liveGoogleSearchboxScript(`
        if (!input) return null;
        const rect = input.getBoundingClientRect();
        return {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      `),
    ),
  ])
  assert.ok(guestRect, 'live Google search box should expose a guest rect')
  return {
    guestRect,
    hostRect,
    x: Math.round(hostRect.left + guestRect.left + guestRect.width / 2),
    y: Math.round(hostRect.top + guestRect.top + guestRect.height / 2),
  }
}

async function hostPointToScreenPoint(hostClient, point) {
  const metrics = await hostClient.evaluate(`(() => ({
    screenX: window.screenX,
    screenY: window.screenY,
    outerHeight: window.outerHeight,
    innerHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
  }))()`)
  return {
    x: Math.round(metrics.screenX + point.x),
    y: Math.round(metrics.screenY + (metrics.outerHeight - metrics.innerHeight) + point.y),
    metrics,
  }
}

async function clickNativeHostPoint(hostClient, point) {
  const helperPath = await nativeMouseHelperPath()
  const screenPoint = await hostPointToScreenPoint(hostClient, point)
  const click = spawnSync(helperPath, [
    String(screenPoint.x),
    String(screenPoint.y),
  ], {
    encoding: 'utf8',
  })
  if (click.status !== 0) {
    throw new Error(`Native click failed at ${JSON.stringify(screenPoint)}:\n${click.stdout}\n${click.stderr}`)
  }
  await sleep(120)
  return screenPoint
}

async function dragNativeHostPoints(hostClient, startPoint, endPoint, options = {}) {
  const helperPath = await nativeDragHelperPath()
  const start = await hostPointToScreenPoint(hostClient, startPoint)
  const end = await hostPointToScreenPoint(hostClient, endPoint)
  const drag = spawnSync(helperPath, [
    String(start.x),
    String(start.y),
    String(end.x),
    String(end.y),
    String(options.steps || 18),
  ], {
    encoding: 'utf8',
  })
  if (drag.status !== 0) {
    throw new Error(`Native drag failed from ${JSON.stringify(start)} to ${JSON.stringify(end)}:\n${drag.stdout}\n${drag.stderr}`)
  }
  await sleep(options.settleMs || 250)
  return { end, start }
}

async function typeNativeText(text) {
  const helperPath = await nativeTextHelperPath()
  const type = spawnSync(helperPath, [text], {
    encoding: 'utf8',
  })
  if (type.status !== 0) {
    throw new Error(`Native text input failed for ${JSON.stringify(text)}:\n${type.stdout}\n${type.stderr}`)
  }
  await sleep(120)
}

function activateElectronForNativeClicks() {
  if (process.platform !== 'darwin') return
  spawnSync('/usr/bin/osascript', [
    '-e',
    'tell application id "com.github.Electron" to activate',
  ], {
    encoding: 'utf8',
    timeout: 2_000,
  })
}

async function clickHostPoint(hostClient, point, options = {}) {
  if (options.native === true) {
    return await clickNativeHostPoint(hostClient, point)
  }
  await hostClient.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: point.x,
    y: point.y,
    button: 'none',
  })
  await sleep(80)
  await hostClient.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1,
  })
  await hostClient.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1,
  })
  return null
}

function trustedDropdownPage(label) {
  return `<!doctype html>
<meta charset="utf-8">
<title>${label}</title>
<style>
  body {
    margin: 0;
    min-height: 100vh;
    font: 14px system-ui, sans-serif;
    background: #f8fafc;
  }
  main {
    padding: 64px;
  }
  button {
    border: 1px solid #94a3b8;
    border-radius: 6px;
    background: white;
    color: #0f172a;
    padding: 10px 14px;
  }
  input {
    border: 1px solid #94a3b8;
    border-radius: 6px;
    color: #0f172a;
    display: block;
    margin-top: 16px;
    padding: 10px 12px;
    width: 240px;
  }
  textarea {
    border: 1px solid #94a3b8;
    border-radius: 999px;
    box-sizing: border-box;
    color: #0f172a;
    display: block;
    font: 18px Arial, sans-serif;
    height: 52px;
    margin-top: 16px;
    overflow: hidden;
    padding: 12px 16px;
    resize: none;
    width: min(360px, calc(100vw - 96px));
  }
  .google-results-shell {
    margin-top: 18px;
    padding-top: 14px;
    width: min(460px, calc(100vw - 96px));
  }
  .google-searchbar {
    align-items: center;
    border: 1px solid #dfe1e5;
    border-radius: 24px;
    box-shadow: 0 1px 6px rgba(32, 33, 36, 0.18);
    box-sizing: border-box;
    display: flex;
    height: 46px;
    padding: 0 14px;
    width: 100%;
  }
  #google-searchbox {
    border: 0;
    border-radius: 0;
    box-sizing: border-box;
    color: #202124;
    display: block;
    flex: 1;
    font: 16px Arial, sans-serif;
    height: 42px;
    margin: 0;
    outline: none;
    overflow: hidden;
    padding: 11px 4px 8px;
    resize: none;
    white-space: pre;
    width: 100%;
  }
  button:hover,
  button[data-open="true"] {
    background: #dcfce7;
    border-color: #22c55e;
  }
  input:hover,
  input:focus,
  textarea:hover,
  textarea:focus,
  #action-button:hover {
    border-color: #22c55e;
    outline: none;
  }
  #action-button {
    display: block;
    margin-top: 16px;
  }
  #dropdown-menu {
    margin-top: 8px;
    width: 220px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: white;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
    padding: 8px;
  }
</style>
<main>
  <button id="dropdown-trigger" aria-haspopup="menu" aria-expanded="false">${label} dropdown</button>
  <div id="dropdown-menu" role="menu" hidden>${label} opened by trusted click</div>
  <button id="action-button" type="button">${label} action 0</button>
  <input id="text-input" value="" placeholder="${label} input">
  <textarea id="selection-input" rows="1">alpha inactive split selection text</textarea>
  <form class="google-results-shell" action="/search" role="search">
    <div class="google-searchbar">
      <textarea id="google-searchbox" name="q" role="combobox" aria-autocomplete="both" aria-expanded="false" autocomplete="off" rows="1" spellcheck="false">google results drag selection text</textarea>
    </div>
  </form>
</main>
<script>
  window.__trustedDropdownEvents = [];
  window.__selectionInputEvents = [];
  window.__googleSearchboxEvents = [];
  window.__trustedActionCount = 0;
  const trigger = document.getElementById('dropdown-trigger');
  const menu = document.getElementById('dropdown-menu');
  const action = document.getElementById('action-button');
  const input = document.getElementById('text-input');
  const selectionInput = document.getElementById('selection-input');
  const googleSearchbox = document.getElementById('google-searchbox');
  function record(event) {
    window.__trustedDropdownEvents.push({
      type: event.type,
      isTrusted: event.isTrusted,
      time: Math.round(performance.now()),
      target: event.target && event.target.id || event.target && event.target.tagName || '',
    });
  }
  function recordSelectionInput(type, event) {
    window.__selectionInputEvents.push({
      type,
      button: event && typeof event.button === 'number' ? event.button : null,
      buttons: event && typeof event.buttons === 'number' ? event.buttons : null,
      clientX: event && typeof event.clientX === 'number' ? event.clientX : null,
      clientY: event && typeof event.clientY === 'number' ? event.clientY : null,
      selectionEnd: selectionInput.selectionEnd,
      selectionStart: selectionInput.selectionStart,
      time: Math.round(performance.now()),
      value: selectionInput.value,
    });
  }
  function recordGoogleSearchbox(type, event) {
    window.__googleSearchboxEvents.push({
      type,
      button: event && typeof event.button === 'number' ? event.button : null,
      buttons: event && typeof event.buttons === 'number' ? event.buttons : null,
      clientX: event && typeof event.clientX === 'number' ? event.clientX : null,
      clientY: event && typeof event.clientY === 'number' ? event.clientY : null,
      selectionEnd: googleSearchbox.selectionEnd,
      selectionStart: googleSearchbox.selectionStart,
      time: Math.round(performance.now()),
      value: googleSearchbox.value,
    });
  }
  for (const node of [trigger, action, input]) {
    for (const type of ['pointerover', 'mouseover', 'pointermove', 'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'focus']) {
      node.addEventListener(type, record);
    }
  }
  for (const type of ['focus', 'mousedown', 'mousemove', 'mouseup', 'click', 'select']) {
    selectionInput.addEventListener(type, (event) => recordSelectionInput(type, event), true);
    googleSearchbox.addEventListener(type, (event) => recordGoogleSearchbox(type, event), true);
  }
  document.addEventListener('selectionchange', (event) => {
    recordSelectionInput('selectionchange', event);
    recordGoogleSearchbox('selectionchange', event);
  }, true);
  trigger.addEventListener('click', (event) => {
    if (!event.isTrusted) {
      document.body.dataset.rejectedUntrustedClick = String(Number(document.body.dataset.rejectedUntrustedClick || '0') + 1);
      return;
    }
    trigger.dataset.open = 'true';
    trigger.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
  });
  action.addEventListener('click', (event) => {
    if (!event.isTrusted) {
      document.body.dataset.rejectedUntrustedClick = String(Number(document.body.dataset.rejectedUntrustedClick || '0') + 1);
      return;
    }
    window.__trustedActionCount += 1;
    action.textContent = '${label} action ' + window.__trustedActionCount;
  });
</script>`
}

async function startTrustedDropdownServer() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const label = url.pathname.includes('right') ? 'right' : 'left'
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    })
    response.end(trustedDropdownPage(label))
  })
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Trusted dropdown fixture server did not expose a TCP port')
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  }
}

// Each case takes 10-15 s in CI; 90 s bounds a hung native input (run
// 46087168300 waited out a 180 s timeout and held its e2e shard for 4 min).
test('Radius split tab first click opens an inactive pane internal project dropdown', { skip: nativeInputSkip, timeout: 90_000 }, async () => {
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-split-dropdown-'))
  const cdpPort = uniquePort(47200)
  const vitePort = uniquePort(5280)
  await seedAuthenticatedRadiusProfile(userDataDir, 'split_dropdown_internal')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: 'radius://chat/?pane=left',
        backgroundUrls: ['radius://chat/?pane=right'],
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(openResult.backgroundTabIds.length, 1, 'Radius should open one background tab for the split')
    const splitSetup = await hostClient.evaluate(
      `window.__browserShellBenchmark.splitActiveWithTabs(${JSON.stringify(openResult.backgroundTabIds)})`,
      { awaitPromise: true },
    )
    assert.equal(splitSetup.leaves.length, 2, 'Radius should expose two split leaves')
    const [leftLeaf, rightLeaf] = splitSetup.leaves
    await waitForContentViewBindings(
      hostClient,
      splitSetup.leaves.map((leaf) => leaf.tabId),
      15_000,
    )

    for (const leaf of splitSetup.leaves) {
      await collectGuestDiagnostics(
        hostClient,
        leaf.tabId,
        `(() => {
          return {
            href: location.href,
            hasProjectTrigger: Boolean(document.querySelector('.newtab-project-control')),
          };
        })()`,
      )
    }
    for (const leaf of splitSetup.leaves) {
      await waitForGuestSelector(hostClient, leaf.tabId, '.newtab-project-control', 30_000)
    }

    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusSplitCell(${JSON.stringify(rightLeaf.cellId)})`,
      { awaitPromise: true },
    )
    activateElectronForNativeClicks()
    const rightInputPoint = await guestPoint(hostClient, rightLeaf.tabId, 'body')
    await clickHostPoint(hostClient, rightInputPoint, { native: true })
    await sleep(500)

    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    const leftProjectPoint = await guestPoint(hostClient, leftLeaf.tabId, '.newtab-project-control')
    await clickHostPoint(hostClient, leftProjectPoint, { native: true })
    await sleep(900)

    const leftResult = await collectGuestDiagnostics(
      hostClient,
      leftLeaf.tabId,
      `(() => {
        const trigger = document.querySelector('.newtab-project-control');
        const dropdown = document.querySelector('.newtab-project-dropdown');
        return {
          triggerExists: Boolean(trigger),
          ariaExpanded: trigger?.getAttribute('aria-expanded') || '',
          dropdownExists: Boolean(dropdown),
          dropdownText: (dropdown?.textContent || '').trim().slice(0, 120),
          activeElement: document.activeElement
            ? {
                tag: document.activeElement.tagName,
                className: document.activeElement.className || '',
                text: (document.activeElement.textContent || '').trim().slice(0, 80),
              }
            : null,
          };
        })()`,
    )
    assert.equal(leftResult.triggerExists, true, 'project dropdown trigger should exist in the left Radius internal page')
    assert.equal(leftResult.ariaExpanded, 'true', 'first click should expand the left project dropdown')
    assert.equal(leftResult.dropdownExists, true, 'first click should render the left project dropdown')

    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    const rightProjectPoint = await guestPoint(hostClient, rightLeaf.tabId, '.newtab-project-control')
    await clickHostPoint(hostClient, rightProjectPoint, { native: true })
    await sleep(900)

    const rightResult = await collectGuestDiagnostics(
      hostClient,
      rightLeaf.tabId,
      `(() => {
        const trigger = document.querySelector('.newtab-project-control');
        const dropdown = document.querySelector('.newtab-project-dropdown');
        return {
          triggerExists: Boolean(trigger),
          ariaExpanded: trigger?.getAttribute('aria-expanded') || '',
          dropdownExists: Boolean(dropdown),
          dropdownText: (dropdown?.textContent || '').trim().slice(0, 120),
          activeElement: document.activeElement
            ? {
                tag: document.activeElement.tagName,
                className: document.activeElement.className || '',
                text: (document.activeElement.textContent || '').trim().slice(0, 80),
              }
            : null,
        };
      })()`,
    )
    assert.equal(rightResult.triggerExists, true, 'project dropdown trigger should exist in the right Radius internal page')
    assert.equal(rightResult.ariaExpanded, 'true', 'first click should expand the right project dropdown after the left dropdown was open')
    assert.equal(rightResult.dropdownExists, true, 'first click should render the right project dropdown after the left dropdown was open')
  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
  }
})

test('Radius split tab first click dispatches trusted page dropdown clicks across panes', { skip: nativeInputSkip, timeout: 90_000 }, async () => {
  const server = await startTrustedDropdownServer()
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-split-trusted-dropdown-'))
  const cdpPort = uniquePort(48200)
  const vitePort = uniquePort(6280)
  await seedAuthenticatedRadiusProfile(userDataDir, 'split_trusted_dropdown')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: `${server.origin}/left`,
        backgroundUrls: [`${server.origin}/right`],
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(openResult.backgroundTabIds.length, 1, 'Radius should open one background tab for the split')
    const splitSetup = await hostClient.evaluate(
      `window.__browserShellBenchmark.splitActiveWithTabs(${JSON.stringify(openResult.backgroundTabIds)})`,
      { awaitPromise: true },
    )
    assert.equal(splitSetup.leaves.length, 2, 'Radius should expose two split leaves')
    const [leftLeaf, rightLeaf] = splitSetup.leaves
    await waitForContentViewBindings(
      hostClient,
      splitSetup.leaves.map((leaf) => leaf.tabId),
      15_000,
    )

    for (const leaf of splitSetup.leaves) {
      await waitForGuestSelector(hostClient, leaf.tabId, '#dropdown-trigger', 30_000)
    }

    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusSplitCell(${JSON.stringify(rightLeaf.cellId)})`,
      { awaitPromise: true },
    )
    activateElectronForNativeClicks()
    const rightBodyPoint = await guestPoint(hostClient, rightLeaf.tabId, 'body')
    await clickHostPoint(hostClient, rightBodyPoint, { native: true })
    await sleep(300)

    const readTrustedState = (tabId) => collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const trigger = document.querySelector('#dropdown-trigger');
        const menu = document.querySelector('#dropdown-menu');
        const action = document.querySelector('#action-button');
        const events = window.__trustedDropdownEvents || [];
        return {
          triggerExists: Boolean(trigger),
          ariaExpanded: trigger?.getAttribute('aria-expanded') || '',
          dropdownExists: Boolean(menu && !menu.hidden),
          actionButtonText: action?.textContent || '',
          activeElementId: document.activeElement?.id || '',
          inputValue: document.querySelector('#text-input')?.value || '',
          rejectedUntrustedClick: document.body.dataset.rejectedUntrustedClick || '0',
          events,
          trustedActionCount: window.__trustedActionCount || 0,
          trustedClickCount: events.filter((event) => event.type === 'click' && event.isTrusted).length,
          trustedDropdownClickCount: events.filter((event) => event.type === 'click' && event.isTrusted && event.target === 'dropdown-trigger').length,
          trustedActionClickCount: events.filter((event) => event.type === 'click' && event.isTrusted && event.target === 'action-button').length,
          trustedInputClickCount: events.filter((event) => event.type === 'click' && event.isTrusted && event.target === 'text-input').length,
          untrustedClickCount: events.filter((event) => event.type === 'click' && !event.isTrusted).length,
        };
      })()`,
    )

    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    const leftProjectPoint = await guestPoint(hostClient, leftLeaf.tabId, '#dropdown-trigger')
    await clickHostPoint(hostClient, leftProjectPoint, { native: true })
    await sleep(900)
    const leftResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftResult.triggerExists, true, 'trusted fixture trigger should exist in the left page')
    assert.equal(leftResult.ariaExpanded, 'true', 'first click should expand the left trusted dropdown')
    assert.equal(leftResult.dropdownExists, true, 'first click should render the left trusted dropdown')
    assert.equal(leftResult.trustedDropdownClickCount, 1, 'left page should receive one trusted dropdown click')

    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    const rightProjectPoint = await guestPoint(hostClient, rightLeaf.tabId, '#dropdown-trigger')
    await clickHostPoint(hostClient, rightProjectPoint, { native: true })
    await sleep(900)
    const rightResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightResult.triggerExists, true, 'trusted fixture trigger should exist in the right page')
    assert.equal(rightResult.ariaExpanded, 'true', 'first click should expand the right trusted dropdown after the left dropdown was open')
    assert.equal(rightResult.dropdownExists, true, 'first click should render the right trusted dropdown after the left dropdown was open')
    assert.equal(rightResult.trustedDropdownClickCount, 1, 'right page should receive one trusted dropdown click')

    const leftActionPoint = await guestPoint(hostClient, leftLeaf.tabId, '#action-button')
    await clickHostPoint(hostClient, leftActionPoint, { native: true })
    await sleep(500)
    const leftActionResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftActionResult.trustedActionCount, 1, 'first click should activate the left trusted button')

    const rightActionPoint = await guestPoint(hostClient, rightLeaf.tabId, '#action-button')
    await clickHostPoint(hostClient, rightActionPoint, { native: true })
    await sleep(500)
    const rightActionResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightActionResult.trustedActionCount, 1, 'first click should activate the right trusted button')

    const leftInputPoint = await guestPoint(hostClient, leftLeaf.tabId, '#text-input')
    await clickHostPoint(hostClient, leftInputPoint, { native: true })
    await sleep(500)
    const leftInputResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftInputResult.activeElementId, 'text-input', 'first click should focus the left trusted input')

    const rightInputPoint = await guestPoint(hostClient, rightLeaf.tabId, '#text-input')
    await clickHostPoint(hostClient, rightInputPoint, { native: true })
    await sleep(500)
    const rightInputResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightInputResult.activeElementId, 'text-input', 'first click should focus the right trusted input')

    await clickHostPoint(hostClient, leftProjectPoint, { native: true })
    await sleep(500)
    const leftSecondDropdownResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftSecondDropdownResult.trustedDropdownClickCount, 2, 'subsequent cross-pane click should still reach the left dropdown')

    await clickHostPoint(hostClient, rightProjectPoint, { native: true })
    await sleep(500)
    const rightSecondDropdownResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightSecondDropdownResult.trustedDropdownClickCount, 2, 'subsequent cross-pane click should still reach the right dropdown')

    await clickHostPoint(hostClient, leftActionPoint, { native: true })
    await sleep(500)
    const leftSecondActionResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftSecondActionResult.trustedActionCount, 2, 'subsequent cross-pane click should still activate the left trusted button')

    await clickHostPoint(hostClient, rightActionPoint, { native: true })
    await sleep(500)
    const rightSecondActionResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightSecondActionResult.trustedActionCount, 2, 'subsequent cross-pane click should still activate the right trusted button')

  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
    await server.close()
  }
})

test('Radius active tab native drag selects Google-like search box text', { skip: nativeInputSkip, timeout: 90_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('native active-tab drag coverage requires macOS CGEvent input')
    return
  }

  const server = await startTrustedDropdownServer()
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-active-google-like-drag-'))
  const cdpPort = uniquePort(49200)
  const vitePort = uniquePort(6380)
  await seedAuthenticatedRadiusProfile(userDataDir, 'active_google_like_drag')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: `${server.origin}/active-google-like`,
        backgroundUrls: [],
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(typeof openResult.activeTabId, 'number', 'Radius should expose an active tab id')
    await waitForContentViewBindings(hostClient, [openResult.activeTabId], 15_000)
    await waitForGuestSelector(hostClient, openResult.activeTabId, '#google-searchbox', 30_000)

    activateElectronForNativeClicks()
    await sleep(300)
    const googleSearchboxPoints = await googleSearchboxDragPoints(hostClient, openResult.activeTabId)
    const nativeGoogleSearchboxDrag = await dragNativeHostPoints(
      hostClient,
      googleSearchboxPoints.start,
      googleSearchboxPoints.end,
      { settleMs: 900, steps: 24 },
    )
    const googleSearchboxResult = await readGoogleSearchboxState(hostClient, openResult.activeTabId)
    assert.equal(
      googleSearchboxResult.value,
      'google results drag selection text',
      'active tab Google-like search box fixture should keep its text value',
    )
    assert.ok(
      googleSearchboxResult.selectedLength > 0,
      `native active-tab drag should select Google-like search box text; evidence=${JSON.stringify({
        googleSearchboxPoints,
        googleSearchboxResult,
        nativeGoogleSearchboxDrag,
      })}`,
    )
  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
    await server.close()
  }
})

test('Radius live Google native drag selects search box text', { skip: nativeInputSkip, timeout: 240_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('live Google native drag coverage requires macOS CGEvent input')
    return
  }
  if (process.env.RADIUS_LIVE_GOOGLE_DRAG_E2E !== '1') {
    t.skip('set RADIUS_LIVE_GOOGLE_DRAG_E2E=1 to run the live Google search box drag regression')
    return
  }

  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-live-google-drag-'))
  const cdpPort = uniquePort(49200)
  const vitePort = uniquePort(6380)
  await seedAuthenticatedRadiusProfile(userDataDir, 'live_google_drag')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: LIVE_GOOGLE_SEARCH_URL,
        backgroundUrls: [],
        timeoutMs: 90_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(typeof openResult.activeTabId, 'number', 'Radius should expose an active tab id')
    await waitForContentViewBindings(hostClient, [openResult.activeTabId], 15_000)
    const liveBox = await waitForLiveGoogleSearchbox(hostClient, openResult.activeTabId, 45_000)
    const prepared = await prepareLiveGoogleSearchbox(hostClient, openResult.activeTabId, LIVE_GOOGLE_SEARCH_TEXT)
    assert.equal(
      prepared.value,
      LIVE_GOOGLE_SEARCH_TEXT,
      `live Google search box should accept the test value; evidence=${JSON.stringify({ liveBox, prepared })}`,
    )

    activateElectronForNativeClicks()
    await sleep(300)
    const liveGooglePoints = await liveGoogleSearchboxDragPoints(hostClient, openResult.activeTabId)
    const nativeGoogleDrag = await dragNativeHostPoints(
      hostClient,
      liveGooglePoints.start,
      liveGooglePoints.end,
      { settleMs: 900, steps: 26 },
    )
    const liveGoogleResult = await readLiveGoogleSearchboxState(hostClient, openResult.activeTabId)
    const sawTrustedDragMove = liveGoogleResult.events.some((event) => event.type === 'mousemove' && event.buttons === 1)
    assert.equal(
      liveGoogleResult.value,
      LIVE_GOOGLE_SEARCH_TEXT,
      'live Google search box should keep its test value after native drag',
    )
    assert.ok(
      sawTrustedDragMove,
      `native drag should deliver left-button mousemove events to live Google; evidence=${JSON.stringify({
        liveGooglePoints,
        liveGoogleResult,
        nativeGoogleDrag,
      })}`,
    )
    assert.ok(
      liveGoogleResult.selectedLength > 0,
      `native drag should select live Google search box text; evidence=${JSON.stringify({
        liveGooglePoints,
        liveGoogleResult,
        nativeGoogleDrag,
      })}`,
    )
  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
  }
})

test('Radius live Google native click type and drag selects search box text', { skip: nativeInputSkip, timeout: 240_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('live Google native click/type/drag coverage requires macOS CGEvent input')
    return
  }
  if (process.env.RADIUS_LIVE_GOOGLE_DRAG_E2E !== '1') {
    t.skip('set RADIUS_LIVE_GOOGLE_DRAG_E2E=1 to run the live Google search box click/type/drag regression')
    return
  }

  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-live-google-native-type-drag-'))
  const cdpPort = uniquePort(49200)
  const vitePort = uniquePort(6380)
  await seedAuthenticatedRadiusProfile(userDataDir, 'live_google_native_type_drag')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: LIVE_GOOGLE_SEARCH_URL,
        backgroundUrls: [],
        timeoutMs: 90_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(typeof openResult.activeTabId, 'number', 'Radius should expose an active tab id')
    await waitForContentViewBindings(hostClient, [openResult.activeTabId], 15_000)
    const liveBox = await waitForLiveGoogleSearchbox(hostClient, openResult.activeTabId, 45_000)
    const prepared = await collectGuestDiagnostics(
      hostClient,
      openResult.activeTabId,
      liveGoogleSearchboxScript(`
        if (!input) return { found: false, href: location.href, candidateCount: candidates.length };
        window.__liveGoogleSearchboxEvents = [];
        const record = (type, event) => {
          window.__liveGoogleSearchboxEvents.push({
            activeTag: document.activeElement?.tagName || '',
            button: event && typeof event.button === 'number' ? event.button : null,
            buttons: event && typeof event.buttons === 'number' ? event.buttons : null,
            clientX: event && typeof event.clientX === 'number' ? event.clientX : null,
            clientY: event && typeof event.clientY === 'number' ? event.clientY : null,
            key: event && typeof event.key === 'string' ? event.key : '',
            selectionEnd: input.selectionEnd,
            selectionStart: input.selectionStart,
            time: Math.round(performance.now()),
            type,
            value: input.value,
          });
        };
        for (const type of ['focus', 'keydown', 'beforeinput', 'input', 'keyup', 'mousedown', 'mousemove', 'mouseup', 'click', 'select']) {
          input.addEventListener(type, (event) => record(type, event), true);
        }
        document.addEventListener('selectionchange', (event) => record('selectionchange', event), true);
        input.value = '';
        input.blur();
        return {
          activeTag: document.activeElement?.tagName || '',
          found: true,
          href: location.href,
          value: input.value,
        };
      `),
    )
    assert.equal(
      prepared.value,
      '',
      `live Google search box should start empty before native typing; evidence=${JSON.stringify({ liveBox, prepared })}`,
    )

    activateElectronForNativeClicks()
    await sleep(300)
    const clickPoint = await liveGoogleSearchboxClickPoint(hostClient, openResult.activeTabId)
    const nativeClick = await clickNativeHostPoint(hostClient, clickPoint)
    await typeNativeText(LIVE_GOOGLE_SEARCH_TEXT)
    await sleep(700)
    const typedResult = await readLiveGoogleSearchboxState(hostClient, openResult.activeTabId)
    const sawNativeTextInput = typedResult.events.some((event) => event.type === 'input')
    assert.equal(
      typedResult.value,
      LIVE_GOOGLE_SEARCH_TEXT,
      `native click/type should put text into live Google search box; evidence=${JSON.stringify({
        clickPoint,
        liveBox,
        nativeClick,
        prepared,
        typedResult,
      })}`,
    )
    assert.ok(
      sawNativeTextInput,
      `live Google should receive input events from native typing; evidence=${JSON.stringify({
        clickPoint,
        nativeClick,
        typedResult,
      })}`,
    )

    const liveGooglePoints = await liveGoogleSearchboxDragPoints(hostClient, openResult.activeTabId)
    const nativeGoogleDrag = await dragNativeHostPoints(
      hostClient,
      liveGooglePoints.start,
      liveGooglePoints.end,
      { settleMs: 900, steps: 26 },
    )
    const liveGoogleResult = await readLiveGoogleSearchboxState(hostClient, openResult.activeTabId)
    const sawTrustedDragMove = liveGoogleResult.events.some((event) => event.type === 'mousemove' && event.buttons === 1)
    assert.equal(
      liveGoogleResult.value,
      LIVE_GOOGLE_SEARCH_TEXT,
      'live Google search box should keep its natively typed value after native drag',
    )
    assert.ok(
      sawTrustedDragMove,
      `native drag should deliver left-button mousemove events after native click/type; evidence=${JSON.stringify({
        liveGooglePoints,
        liveGoogleResult,
        nativeGoogleDrag,
      })}`,
    )
    assert.ok(
      liveGoogleResult.selectedLength > 0,
      `native click/type/drag should select live Google search box text; evidence=${JSON.stringify({
        clickPoint,
        liveGooglePoints,
        liveGoogleResult,
        nativeClick,
        nativeGoogleDrag,
        typedResult,
      })}`,
    )
  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
  }
})

test('Radius split tab native clicks dispatch trusted controls across panes repeatedly', { skip: nativeInputSkip, timeout: 90_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('native split-click coverage requires macOS CGEvent input')
    return
  }

  const server = await startTrustedDropdownServer()
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-split-native-trusted-dropdown-'))
  const cdpPort = uniquePort(49200)
  const vitePort = uniquePort(6380)
  await seedAuthenticatedRadiusProfile(userDataDir, 'split_native_trusted_dropdown')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: `${server.origin}/left`,
        backgroundUrls: [`${server.origin}/right`],
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(openResult.backgroundTabIds.length, 1, 'Radius should open one background tab for the native split test')
    const splitSetup = await hostClient.evaluate(
      `window.__browserShellBenchmark.splitActiveWithTabs(${JSON.stringify(openResult.backgroundTabIds)})`,
      { awaitPromise: true },
    )
    assert.equal(splitSetup.leaves.length, 2, 'Radius should expose two split leaves for the native split test')
    const [leftLeaf, rightLeaf] = splitSetup.leaves
    await waitForContentViewBindings(
      hostClient,
      splitSetup.leaves.map((leaf) => leaf.tabId),
      15_000,
    )

    for (const leaf of splitSetup.leaves) {
      await waitForGuestSelector(hostClient, leaf.tabId, '#dropdown-trigger', 30_000)
    }

    const readTrustedState = (tabId) => collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const trigger = document.querySelector('#dropdown-trigger');
        const menu = document.querySelector('#dropdown-menu');
        const action = document.querySelector('#action-button');
        const events = window.__trustedDropdownEvents || [];
        return {
          triggerExists: Boolean(trigger),
          ariaExpanded: trigger?.getAttribute('aria-expanded') || '',
          dropdownExists: Boolean(menu && !menu.hidden),
          actionButtonText: action?.textContent || '',
          activeElementId: document.activeElement?.id || '',
          inputValue: document.querySelector('#text-input')?.value || '',
          rejectedUntrustedClick: document.body.dataset.rejectedUntrustedClick || '0',
          events,
          trustedActionCount: window.__trustedActionCount || 0,
          trustedClickCount: events.filter((event) => event.type === 'click' && event.isTrusted).length,
          trustedDropdownClickCount: events.filter((event) => event.type === 'click' && event.isTrusted && event.target === 'dropdown-trigger').length,
          trustedActionClickCount: events.filter((event) => event.type === 'click' && event.isTrusted && event.target === 'action-button').length,
          trustedInputClickCount: events.filter((event) => event.type === 'click' && event.isTrusted && event.target === 'text-input').length,
          untrustedClickCount: events.filter((event) => event.type === 'click' && !event.isTrusted).length,
        };
      })()`,
    )

    const readHostSplitFocus = () => hostClient.evaluate(`(() => ({
      cells: [...document.querySelectorAll('.browser-split-cell[data-split="true"]')].map((cell) => ({
        focused: cell.dataset.focused === 'true',
        webContentsId: cell.querySelector('contentview')?.getBoundWebContentsId?.() ?? null,
      })),
      hasResizePreview: Boolean(document.querySelector('.browser-split-resize-preview')),
    }))()`)

    const assertHostSplitFocus = async (expectedTabId, label) => {
      const focus = await readHostSplitFocus()
      const focused = focus.cells.filter((cell) => cell.focused)
      const diagnostics = await hostClient.evaluate('window.__browserShellBenchmark.diagnostics?.()')
      const focusEvents = diagnostics?.events?.filter((event) =>
        /focus|highlight|nativeWindow|activeContentView/i.test(event.name),
      ).slice(-80)
      assert.deepEqual(
        focused.map((cell) => cell.webContentsId),
        [expectedTabId],
        `${label}; evidence=${JSON.stringify({ focus, focusEvents })}`,
      )
      return focus
    }

    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusSplitCell(${JSON.stringify(rightLeaf.cellId)})`,
      { awaitPromise: true },
    )
    activateElectronForNativeClicks()
    await sleep(300)

    const leftProjectPoint = await guestPoint(hostClient, leftLeaf.tabId, '#dropdown-trigger')
    await clickHostPoint(hostClient, leftProjectPoint, { native: true })
    await sleep(700)
    const leftFirstDropdown = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftFirstDropdown.trustedDropdownClickCount, 1, 'native first click should open the left trusted dropdown')

    const rightProjectPoint = await guestPoint(hostClient, rightLeaf.tabId, '#dropdown-trigger')
    await clickHostPoint(hostClient, rightProjectPoint, { native: true })
    await sleep(700)
    const rightFirstDropdown = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightFirstDropdown.trustedDropdownClickCount, 1, 'native first click should open the right trusted dropdown after left is open')

    await clickHostPoint(hostClient, leftProjectPoint, { native: true })
    await sleep(500)
    const leftSecondDropdown = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftSecondDropdown.trustedDropdownClickCount, 2, 'native subsequent click should still reach the left dropdown')

    await clickHostPoint(hostClient, rightProjectPoint, { native: true })
    await sleep(500)
    const rightSecondDropdown = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightSecondDropdown.trustedDropdownClickCount, 2, 'native subsequent click should still reach the right dropdown')

    const leftActionPoint = await guestPoint(hostClient, leftLeaf.tabId, '#action-button')
    await clickHostPoint(hostClient, leftActionPoint, { native: true })
    await sleep(500)
    const leftActionResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftActionResult.trustedActionCount, 1, 'native cross-pane click should activate the left trusted button')

    const rightActionPoint = await guestPoint(hostClient, rightLeaf.tabId, '#action-button')
    await clickHostPoint(hostClient, rightActionPoint, { native: true })
    await sleep(500)
    const rightActionResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightActionResult.trustedActionCount, 1, 'native cross-pane click should activate the right trusted button')

    const leftInputPoint = await guestPoint(hostClient, leftLeaf.tabId, '#text-input')
    await clickHostPoint(hostClient, leftInputPoint, { native: true })
    await sleep(500)
    await typeNativeText('left')
    await sleep(300)
    const leftInputResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftInputResult.activeElementId, 'text-input', 'native cross-pane click should leave the left input focused')
    assert.match(leftInputResult.inputValue, /left/, 'native typing should land in the left trusted input')

    const rightInputPoint = await guestPoint(hostClient, rightLeaf.tabId, '#text-input')
    await clickHostPoint(hostClient, rightInputPoint, { native: true })
    await sleep(500)
    await typeNativeText('right')
    await sleep(300)
    const rightInputResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightInputResult.activeElementId, 'text-input', 'native cross-pane click should leave the right input focused')
    assert.match(rightInputResult.inputValue, /right/, 'native typing should land in the right trusted input')

    await clickHostPoint(hostClient, leftInputPoint, { native: true })
    await sleep(500)
    await typeNativeText('again')
    await sleep(300)
    const leftInputAgainResult = await readTrustedState(leftLeaf.tabId)
    assert.equal(leftInputAgainResult.activeElementId, 'text-input', 'subsequent native cross-pane click should leave the left trusted input focused')
    assert.match(leftInputAgainResult.inputValue, /left/, 'subsequent native typing should preserve previous left trusted input text')
    assert.match(leftInputAgainResult.inputValue, /again/, 'subsequent native typing should land in the left trusted input')

    await clickHostPoint(hostClient, rightInputPoint, { native: true })
    await sleep(500)
    await typeNativeText('again')
    await sleep(300)
    const rightInputAgainResult = await readTrustedState(rightLeaf.tabId)
    assert.equal(rightInputAgainResult.activeElementId, 'text-input', 'subsequent native cross-pane click should leave the right trusted input focused')
    assert.match(rightInputAgainResult.inputValue, /right/, 'subsequent native typing should preserve previous right trusted input text')
    assert.match(rightInputAgainResult.inputValue, /again/, 'subsequent native typing should land in the right trusted input')

    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    for (let index = 0; index < 12; index += 1) {
      const leaf = index % 2 === 0 ? leftLeaf : rightLeaf
      const point = index % 2 === 0 ? leftInputPoint : rightInputPoint
      await clickHostPoint(hostClient, point, { native: true })
      await sleep(120)
      await assertHostSplitFocus(leaf.tabId, `rapid native input alternation ${index} should own the blue split focus`)
    }

    await clickHostPoint(hostClient, rightInputPoint, { native: true })
    await sleep(200)
    await assertHostSplitFocus(rightLeaf.tabId, 'right input should own focus before divider resize')
    const resizeHandleRect = await hostClient.evaluate(`(() => {
      const rect = document.querySelector('.browser-split-resize-handle[data-axis="horizontal"]').getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    })()`)
    const resizeStart = {
      x: Math.round(resizeHandleRect.left + resizeHandleRect.width / 2),
      y: Math.round(resizeHandleRect.top + resizeHandleRect.height / 2),
    }
    await dragNativeHostPoints(
      hostClient,
      resizeStart,
      { x: resizeStart.x - 72, y: resizeStart.y },
      { settleMs: 400, steps: 18 },
    )
    const focusAfterResize = await assertHostSplitFocus(
      rightLeaf.tabId,
      'divider resize should preserve the previously focused right pane',
    )
    assert.equal(focusAfterResize.hasResizePreview, false, 'live divider resize should not render a second blue focus-like guide')

    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    const leftSelectionPoints = await selectionInputDragPoints(hostClient, leftLeaf.tabId)
    const nativeSelectionDrag = await dragNativeHostPoints(
      hostClient,
      leftSelectionPoints.start,
      leftSelectionPoints.end,
      { settleMs: 900, steps: 22 },
    )
    const leftSelectionResult = await readSelectionInputState(hostClient, leftLeaf.tabId)
    assert.equal(
      leftSelectionResult.value,
      'alpha inactive split selection text',
      'inactive split selection fixture should keep its text value',
    )
    assert.ok(
      leftSelectionResult.selectedLength > 0,
      `native cross-pane drag should select inactive split text input text; evidence=${JSON.stringify({
        leftSelectionPoints,
        leftSelectionResult,
        nativeSelectionDrag,
      })}`,
    )

    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusSplitCell(${JSON.stringify(rightLeaf.cellId)})`,
      { awaitPromise: true },
    )
    await sleep(300)
    await hostClient.evaluate('window.__browserShellBenchmark.clearDiagnostics?.()')
    const leftGoogleSearchboxPoints = await googleSearchboxDragPoints(hostClient, leftLeaf.tabId)
    const nativeGoogleSearchboxDrag = await dragNativeHostPoints(
      hostClient,
      leftGoogleSearchboxPoints.start,
      leftGoogleSearchboxPoints.end,
      { settleMs: 900, steps: 24 },
    )
    const leftGoogleSearchboxResult = await readGoogleSearchboxState(hostClient, leftLeaf.tabId)
    assert.equal(
      leftGoogleSearchboxResult.value,
      'google results drag selection text',
      'Google-like inactive split search box fixture should keep its text value',
    )
    assert.ok(
      leftGoogleSearchboxResult.selectedLength > 0,
      `native cross-pane drag should select inactive Google-like search box text; evidence=${JSON.stringify({
        leftGoogleSearchboxPoints,
        leftGoogleSearchboxResult,
        nativeGoogleSearchboxDrag,
      })}`,
    )

  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
    await server.close()
  }
})

test('Radius split tab native clicks keep internal editors focused across panes', { skip: nativeInputSkip, timeout: 90_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('native split-click coverage requires macOS CGEvent input')
    return
  }

  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-split-native-internal-editor-'))
  const cdpPort = uniquePort(50200)
  const vitePort = uniquePort(6480)
  await seedAuthenticatedRadiusProfile(userDataDir, 'split_native_internal_editor')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: 'radius://chat/?pane=left&editorFocus=1',
        backgroundUrls: ['radius://chat/?pane=right&editorFocus=1'],
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(openResult.backgroundTabIds.length, 1, 'Radius should open one background tab for the internal editor split test')
    const splitSetup = await hostClient.evaluate(
      `window.__browserShellBenchmark.splitActiveWithTabs(${JSON.stringify(openResult.backgroundTabIds)})`,
      { awaitPromise: true },
    )
    assert.equal(splitSetup.leaves.length, 2, 'Radius should expose two split leaves for the internal editor split test')
    const [leftLeaf, rightLeaf] = splitSetup.leaves
    await waitForContentViewBindings(
      hostClient,
      splitSetup.leaves.map((leaf) => leaf.tabId),
      15_000,
    )

    for (const leaf of splitSetup.leaves) {
      await waitForGuestSelector(hostClient, leaf.tabId, '.ProseMirror', 30_000)
    }

    const readEditorState = (tabId) => collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const editor = document.querySelector('.ProseMirror');
        const active = document.activeElement;
        return {
          hasEditor: Boolean(editor),
          documentHasFocus: document.hasFocus(),
          activeTag: active?.tagName || '',
          activeClassName: active?.className || '',
          activeIsEditor: Boolean(editor && active === editor),
          editorContainsSelection: Boolean(editor && getSelection()?.anchorNode && editor.contains(getSelection().anchorNode)),
          editorText: (editor?.textContent || '').trim(),
        };
      })()`,
    )

    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusSplitCell(${JSON.stringify(rightLeaf.cellId)})`,
      { awaitPromise: true },
    )
    activateElectronForNativeClicks()
    await sleep(300)

    const leftEditorPoint = await guestPoint(hostClient, leftLeaf.tabId, '.ProseMirror')
    await clickHostPoint(hostClient, leftEditorPoint, { native: true })
    await sleep(900)
    await typeNativeText('leftinput')
    await sleep(500)
    const leftEditorResult = await readEditorState(leftLeaf.tabId)
    assert.equal(leftEditorResult.activeIsEditor, true, 'native cross-pane click should leave the left Radius internal editor focused')
    assert.match(leftEditorResult.editorText, /leftinput/, 'native typing should land in the left Radius internal editor')

    const rightEditorPoint = await guestPoint(hostClient, rightLeaf.tabId, '.ProseMirror')
    await clickHostPoint(hostClient, rightEditorPoint, { native: true })
    await sleep(900)
    await typeNativeText('rightinput')
    await sleep(500)
    const rightEditorResult = await readEditorState(rightLeaf.tabId)
    assert.equal(rightEditorResult.activeIsEditor, true, 'native cross-pane click should leave the right Radius internal editor focused')
    assert.match(rightEditorResult.editorText, /rightinput/, 'native typing should land in the right Radius internal editor')

  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
  }
})

test('Radius split tab native clicks keep internal project search inputs focused across panes', { skip: nativeInputSkip, timeout: 90_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('native split-click coverage requires macOS CGEvent input')
    return
  }

  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-split-native-project-search-'))
  const cdpPort = uniquePort(51200)
  const vitePort = uniquePort(6580)
  await seedAuthenticatedRadiusProfile(userDataDir, 'split_native_project_search')
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, DEFAULT_APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      DEFAULT_APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await waitForBridge(hostClient)
    await hostClient.evaluate(`(() => {
      window.__browserShellBenchmark.clearDiagnostics?.();
      return true;
    })()`)

    const openResult = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: 'radius://chat/?pane=left&projectSearch=1',
        backgroundUrls: ['radius://chat/?pane=right&projectSearch=1'],
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    assert.equal(openResult.backgroundTabIds.length, 1, 'Radius should open one background tab for the project search split test')
    const splitSetup = await hostClient.evaluate(
      `window.__browserShellBenchmark.splitActiveWithTabs(${JSON.stringify(openResult.backgroundTabIds)})`,
      { awaitPromise: true },
    )
    assert.equal(splitSetup.leaves.length, 2, 'Radius should expose two split leaves for the project search split test')
    const [leftLeaf, rightLeaf] = splitSetup.leaves
    await waitForContentViewBindings(
      hostClient,
      splitSetup.leaves.map((leaf) => leaf.tabId),
      15_000,
    )

    for (const leaf of splitSetup.leaves) {
      await waitForGuestSelector(hostClient, leaf.tabId, '.newtab-project-control', 30_000)
    }

    const readProjectSearchState = (tabId) => collectGuestDiagnostics(
      hostClient,
      tabId,
      `(() => {
        const dropdown = document.querySelector('.newtab-project-dropdown');
        const input = document.querySelector('.newtab-project-dropdown-search input');
        const active = document.activeElement;
        return {
          hasDropdown: Boolean(dropdown),
          hasInput: Boolean(input),
          documentHasFocus: document.hasFocus(),
          activeTag: active?.tagName || '',
          activeClassName: active?.className || '',
          activeIsInput: Boolean(input && active === input),
          inputValue: input?.value || '',
        };
      })()`,
    )

    await hostClient.evaluate(
      `window.__browserShellBenchmark.focusSplitCell(${JSON.stringify(rightLeaf.cellId)})`,
      { awaitPromise: true },
    )
    activateElectronForNativeClicks()
    await sleep(300)

    const leftProjectPoint = await guestPoint(hostClient, leftLeaf.tabId, '.newtab-project-control')
    await clickHostPoint(hostClient, leftProjectPoint, { native: true })
    await sleep(900)
    await typeNativeText('left')
    await sleep(500)
    const leftSearchResult = await readProjectSearchState(leftLeaf.tabId)
    assert.equal(leftSearchResult.activeIsInput, true, 'native cross-pane click should keep the left project search input focused')
    assert.match(leftSearchResult.inputValue, /left/, 'native typing should land in the left project search input')

    const rightProjectPoint = await guestPoint(hostClient, rightLeaf.tabId, '.newtab-project-control')
    await clickHostPoint(hostClient, rightProjectPoint, { native: true })
    await sleep(900)
    await typeNativeText('right')
    await sleep(500)
    const rightSearchResult = await readProjectSearchState(rightLeaf.tabId)
    assert.equal(rightSearchResult.activeIsInput, true, 'native cross-pane click should keep the right project search input focused')
    assert.match(rightSearchResult.inputValue, /right/, 'native typing should land in the right project search input')

    const leftSearchInputPoint = await guestPoint(hostClient, leftLeaf.tabId, '.newtab-project-dropdown-search input')
    await clickHostPoint(hostClient, leftSearchInputPoint, { native: true })
    await sleep(900)
    await typeNativeText('again')
    await sleep(500)
    const leftSecondSearchResult = await readProjectSearchState(leftLeaf.tabId)
    assert.equal(leftSecondSearchResult.activeIsInput, true, 'subsequent native cross-pane click should keep the left project search input focused')
    assert.match(leftSecondSearchResult.inputValue, /again/, 'subsequent native typing should land in the left project search input')

    const rightSearchInputPoint = await guestPoint(hostClient, rightLeaf.tabId, '.newtab-project-dropdown-search input')
    await clickHostPoint(hostClient, rightSearchInputPoint, { native: true })
    await sleep(900)
    await typeNativeText('again')
    await sleep(500)
    const rightSecondSearchResult = await readProjectSearchState(rightLeaf.tabId)
    assert.equal(rightSecondSearchResult.activeIsInput, true, 'subsequent native cross-pane click should keep the right project search input focused')
    assert.match(rightSecondSearchResult.inputValue, /again/, 'subsequent native typing should land in the right project search input')

  } finally {
    hostClient?.close()
    await stopRadius(app)
    await removeUserDataDir(userDataDir)
  }
})
