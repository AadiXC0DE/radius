/* global clearTimeout, process, window, setTimeout */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import WebSocket from 'ws'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')
const solRoot = join(repoRoot, 'sol')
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
  const envPath = process.env.SOL_ELECTRON_EXEC_PATH
    || process.env.LOCAL_ELECTRON_EXEC_PATH
    || process.env.ELECTRON_EXEC_PATH
  if (envPath) return resolve(envPath)

  const make = spawnSync('make', ['sol-electron-env'], {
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

async function createChromeTabsHighlightExtension(userDataDir) {
  const extensionDir = join(userDataDir, 'chrome-tabs-highlight-extension')
  await mkdir(extensionDir, { recursive: true })
  await writeFile(
    join(extensionDir, 'manifest.json'),
    JSON.stringify({
      name: 'M3 Chrome Tabs Highlight Harness',
      version: '1.0.0',
      manifest_version: 3,
      permissions: ['tabs'],
      host_permissions: ['<all_urls>'],
      background: { service_worker: 'background.js' },
      content_scripts: [
        {
          matches: ['<all_urls>'],
          js: ['content.js'],
          run_at: 'document_start',
        },
      ],
    }),
    'utf8',
  )
  await writeFile(
    join(extensionDir, 'background.js'),
    `const recordedEvents = [];
const eventWaiters = [];

const clone = (value) => JSON.parse(JSON.stringify(value));

const eventMatches = (event, filter = {}) => {
  if (filter.name && event.name !== filter.name) return false;
  if (Number.isInteger(filter.windowId)) {
    const args = event.args || [];
    const match = args.find((arg) => arg && typeof arg === 'object' && (
      arg.windowId === filter.windowId ||
      arg.id === filter.windowId
    ));
    if (!match) return false;
  }
  if (Number.isInteger(filter.tabId)) {
    const args = event.args || [];
    const match = args.find((arg) => arg === filter.tabId || (
      arg && typeof arg === 'object' && (
        arg.tabId === filter.tabId ||
        arg.id === filter.tabId
      )
    ));
    if (!match) return false;
  }
  if (Array.isArray(filter.tabIds)) {
    const expected = filter.tabIds.slice().sort((left, right) => left - right);
    const args = event.args || [];
    const match = args.find((arg) => arg && typeof arg === 'object' && Array.isArray(arg.tabIds));
    const actual = match?.tabIds?.slice().sort((left, right) => left - right) || [];
    if (expected.length !== actual.length || expected.some((value, index) => value !== actual[index])) {
      return false;
    }
  }
  return true;
};

const notifyEventWaiters = () => {
  for (let index = eventWaiters.length - 1; index >= 0; index -= 1) {
    const waiter = eventWaiters[index];
    const event = recordedEvents.find((candidate) => eventMatches(candidate, waiter.filter));
    if (!event) continue;
    clearTimeout(waiter.timer);
    eventWaiters.splice(index, 1);
    waiter.resolve(event);
  }
};

const recordEvent = (name, args) => {
  const event = { name, args: clone(args), at: Date.now() };
  recordedEvents.push(event);
  if (recordedEvents.length > 100) recordedEvents.shift();
  notifyEventWaiters();
};

const waitForRecordedEvent = (filter, timeout = 10000) => {
  const existing = recordedEvents.find((event) => eventMatches(event, filter));
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const waiterIndex = eventWaiters.findIndex((waiter) => waiter.resolve === resolve);
      if (waiterIndex >= 0) eventWaiters.splice(waiterIndex, 1);
      reject(new Error(\`Timed out waiting for \${JSON.stringify(filter)}\`));
    }, timeout);
    eventWaiters.push({ filter, resolve, reject, timer });
  });
};

chrome.tabs.onActivated?.addListener((activeInfo) => {
  recordEvent('tabs.onActivated', [activeInfo]);
});
chrome.tabs.onHighlighted?.addListener((highlightInfo) => {
  recordEvent('tabs.onHighlighted', [highlightInfo]);
});
chrome.tabs.onHighlightChanged?.addListener((highlightInfo) => {
  recordEvent('tabs.onHighlightChanged', [highlightInfo]);
});

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request?.type !== 'sol-chrome-tabs-highlight-harness:request') return false;
  (async () => {
    const args = Array.isArray(request.args) ? request.args : [];
    switch (request.method) {
      case 'clearEvents':
        recordedEvents.length = 0;
        return { ok: true };
      case 'highlight':
        return await chrome.tabs.highlight(args[0]);
      case 'query':
        return await chrome.tabs.query(args[0] || {});
      case 'waitForEvent':
        return await waitForRecordedEvent(args[0] || {}, args[1] || 10000);
      default:
        throw new Error(\`Unknown harness method: \${request.method}\`);
    }
  })().then(
    (result) => sendResponse({ ok: true, result }),
    (error) => sendResponse({ ok: false, error: error?.message || String(error) }),
  );
  return true;
});
`,
    'utf8',
  )
  await writeFile(
    join(extensionDir, 'content.js'),
    `window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const request = event.data;
  if (request?.type !== 'sol-chrome-tabs-highlight-harness:request') return;
  chrome.runtime.sendMessage(request, (response) => {
    window.postMessage({
      type: 'sol-chrome-tabs-highlight-harness:response',
      id: request.id,
      response,
    }, '*');
  });
});
`,
    'utf8',
  )
  return extensionDir
}

async function seedAuthenticatedSolProfile(userDataDir, label) {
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
          firstName: 'Sol',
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

function launchSol({ electronPath, userDataDir, cdpPort, vitePort, extensionPath }) {
  const earlySchemes = [
    {
      scheme: 'sol',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
    {
      scheme: 'browser-shell',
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
    SOL_ELECTRON_EXEC_PATH: electronPath,
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--disable-features=CalculateNativeWinOcclusion',
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify(earlySchemes),
    ELECTRON_OS_CRYPT_APP_NAME: 'Sol Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    SOL_AUTH_BYPASS: process.env.SOL_AUTH_BYPASS || '1',
    ...(extensionPath ? { BROWSER_SHELL_LOAD_EXTENSION: extensionPath } : {}),
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_current_window_events',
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
    cwd: solRoot,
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

async function stopSol(app) {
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
  throw new Error('Sol current-window bridge did not become ready')
}

function currentWindowSmokeScript(extensionHarnessUrl) {
  return `(${async (extensionHarnessUrl) => {
    const ns = window.webContents
    const nativeBrowser = window.browserShell.nativeBrowser
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const events = []
    const storeSnapshots = []
    const steps = []
    let extensionHarnessTab = null

    const fail = (message, data = {}) => {
      throw new Error(`${message}: ${JSON.stringify(data)}`)
    }
    const arraysEqual = (left, right) => (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => value === right[index])
    )
    const eventSummary = (ids, details) => ({
      ids: [...ids],
      revision: details.revision,
      layoutRevision: details.layoutRevision,
      activeTabId: details.activeTabId ?? null,
      cause: details.cause ?? null,
      states: Array.isArray(details.states)
        ? details.states.map((state) => ({
            id: state.id,
            browserTabId: state.browserTabId,
            browserWindowId: state.browserWindowId,
            pinned: state.pinned,
            highlighted: state.highlighted,
            groupId: state.groupId,
            openerTabId: state.openerTabId,
            metadata: state.metadata,
            frozen: state.frozen,
            discarded: state.discarded,
            needsAttention: state.needsAttention,
            autoDiscardable: state.autoDiscardable,
            materialized: state.materialized,
          }))
        : [],
    })
    const structuralEventSignature = (event) => JSON.stringify({
      ids: event.ids,
      layoutRevision: event.layoutRevision,
      activeTabId: event.activeTabId,
      states: event.states.map((state) => ({
        id: state.id,
        browserTabId: state.browserTabId,
        browserWindowId: state.browserWindowId,
        pinned: state.pinned,
        highlighted: state.highlighted,
        groupId: state.groupId,
        openerTabId: state.openerTabId,
        metadata: state.metadata,
      })),
    })
    const completeEventSignature = (event) => JSON.stringify({
      ids: event.ids,
      layoutRevision: event.layoutRevision,
      activeTabId: event.activeTabId,
      states: event.states,
    })
    const summarizeSnapshot = () => {
      const snapshot = ns.getCurrentWindowSnapshot()
      return {
        ids: [...snapshot.ids],
        revision: snapshot.revision,
        layoutRevision: snapshot.layoutRevision,
        activeTabId: snapshot.activeTabId,
        pinnedIds: snapshot.states.filter((state) => state.pinned === true).map((state) => state.id),
        states: snapshot.states.map((state) => ({
          id: state.id,
          browserTabId: state.browserTabId,
          browserWindowId: state.browserWindowId,
          pinned: state.pinned,
          highlighted: state.highlighted,
          groupId: state.groupId,
        })),
        groups: snapshot.groups.map((group) => ({
          id: group.id,
          groupId: group.groupId,
          index: group.index,
          title: group.title,
          color: group.color,
          collapsed: group.collapsed,
        })),
        validation: snapshot.validation,
      }
    }
    const stateFor = (snapshot, id) => snapshot.states.find((state) => state.id === id)
    const browserTabIdFor = (snapshot, id) => {
      const state = stateFor(snapshot, id)
      return state?.browserTabId ?? id
    }
    const waitForQuietEvents = async (startIndex, beforeRevision) => {
      const startedAt = Date.now()
      let lastCount = events.length
      let lastChangeAt = Date.now()
      while (Date.now() - startedAt < 2500) {
        const newEvents = events.slice(startIndex)
        const freshEvents = newEvents.filter((event) => event.revision > beforeRevision)
        if (events.length !== lastCount) {
          lastCount = events.length
          lastChangeAt = Date.now()
        }
        if (freshEvents.length > 0 && Date.now() - lastChangeAt >= 150) {
          return { newEvents, freshEvents }
        }
        await sleep(25)
      }
      return {
        newEvents: events.slice(startIndex),
        freshEvents: events.slice(startIndex).filter((event) => event.revision > beforeRevision),
      }
    }
    const assertValidSnapshot = (label, snapshot) => {
      if (!snapshot.validation?.valid) {
        fail(`${label} produced invalid native tab model`, {
          issues: snapshot.validation?.issues,
          snapshot,
        })
      }
      const stateIds = snapshot.states.map((state) => state.id)
      if (!arraysEqual(stateIds, snapshot.ids)) {
        fail(`${label} state order does not match ids`, { stateIds, ids: snapshot.ids })
      }
    }
    const assertNativeCurrentWindowEvent = (label, event) => {
      if (event.cause?.source !== 'native') {
        fail(`${label} did not finish with a native current-window event`, { event })
      }
    }
    const callChromeTabsHighlightHarness = async (method, args = []) => {
      if (!extensionHarnessTab) throw new Error('chrome.tabs highlight harness tab is unavailable')
      return await extensionHarnessTab.executeJavaScript(`new Promise((resolve, reject) => {
        const id = 'chrome-tabs-highlight-' + Date.now() + '-' + Math.random();
        const timer = setTimeout(() => {
          window.removeEventListener('message', onMessage);
          reject(new Error('chrome.tabs highlight harness timed out for ${method}'));
        }, 10000);
        function onMessage(event) {
          const message = event.data;
          if (event.source !== window || message?.type !== 'sol-chrome-tabs-highlight-harness:response' || message.id !== id) return;
          clearTimeout(timer);
          window.removeEventListener('message', onMessage);
          if (message.response?.ok !== true) {
            reject(new Error(message.response?.error || 'chrome.tabs highlight harness failed for ${method}'));
            return;
          }
          resolve(message.response.result);
        }
        window.addEventListener('message', onMessage);
        window.postMessage({
          type: 'sol-chrome-tabs-highlight-harness:request',
          id,
          method: ${JSON.stringify(method)},
          args: ${JSON.stringify(args)},
        }, '*');
      })`)
    }
    const runStep = async (label, action, verify, options = {}) => {
      const before = summarizeSnapshot()
      assertValidSnapshot(`${label} before`, before)
      const startIndex = events.length
      const result = await action()
      const { newEvents, freshEvents } = await waitForQuietEvents(startIndex, before.revision)
      const after = summarizeSnapshot()
      assertValidSnapshot(`${label} after`, after)
      if (freshEvents.length < 1 || newEvents.length < 1) {
        fail(`${label} expected at least one dispatched current-window event`, {
          before,
          after,
          newEvents,
          freshEvents,
        })
      }
      if (options.expectSingleEvent === true) {
        const structuralSignatures = new Set(newEvents.map(structuralEventSignature))
        const completeSignatures = new Set(newEvents.map(completeEventSignature))
        if (structuralSignatures.size !== 1 || completeSignatures.size !== newEvents.length) {
          fail(`${label} expected one structural event with no duplicate payloads`, {
            before,
            after,
            newEvents,
            freshEvents,
            structuralEventCount: structuralSignatures.size,
            completeEventCount: completeSignatures.size,
          })
        }
      }
      for (const event of newEvents) {
        if (event.revision <= before.revision) {
          fail(`${label} dispatched a stale current-window revision`, { before, event, newEvents })
        }
      }
      for (let index = 1; index < newEvents.length; index += 1) {
        if (newEvents[index].revision <= newEvents[index - 1].revision) {
          fail(`${label} dispatched non-monotonic current-window revisions`, { newEvents })
        }
      }
      const event = freshEvents[freshEvents.length - 1]
      if (event.revision !== after.revision) {
        fail(`${label} event revision does not match final snapshot`, { event, after })
      }
      if (event.layoutRevision !== after.layoutRevision) {
        fail(`${label} layout revision does not match final snapshot`, { event, after })
      }
      if (!arraysEqual(event.ids, after.ids)) {
        fail(`${label} event ids do not match final snapshot`, { event, after })
      }
      const eventStateIds = event.states.map((state) => state.id)
      if (!arraysEqual(eventStateIds, event.ids)) {
        fail(`${label} event states do not match final ids`, { event, after, eventStateIds })
      }
      if (event.activeTabId !== after.activeTabId) {
        fail(`${label} event active id does not match final snapshot`, { event, after })
      }
      verify?.({ before, after, event, result })
      steps.push({
        label,
        beforeRevision: before.revision,
        firstEventRevision: freshEvents[0].revision,
        eventRevision: event.revision,
        eventCount: newEvents.length,
        freshEventCount: freshEvents.length,
        layoutRevision: event.layoutRevision,
        ids: event.ids,
        activeTabId: event.activeTabId,
        cause: event.cause,
      })
      return { before, after, event, result }
    }

    const setupBeforeIds = new Set(summarizeSnapshot().ids)
    await window.__browserShellBenchmark.openBlankTabs(4)
    await sleep(250)
    const setupAfter = summarizeSnapshot()
    const createdIds = setupAfter.ids.filter((id) => !setupBeforeIds.has(id))
    if (createdIds.length < 4) {
      fail('benchmark setup did not create four smoke tabs', { setupBeforeIds: [...setupBeforeIds], setupAfter, createdIds })
    }
    const [aId, bId, cId, dId] = createdIds.slice(-4)
    const a = ns.fromId(aId, { adopt: true, assumeInCurrentWindow: true })
    const b = ns.fromId(bId, { adopt: true, assumeInCurrentWindow: true })
    const c = ns.fromId(cId, { adopt: true, assumeInCurrentWindow: true })
    const d = ns.fromId(dId, { adopt: true, assumeInCurrentWindow: true })
    if (!a || !b || !c || !d) fail('setup could not resolve all smoke tab handles', { createdIds })
    extensionHarnessTab = d
    await Promise.resolve(d.loadURL(extensionHarnessUrl))
    await sleep(750)
    await window.__browserShellBenchmark.focusTab(a.id)
    await sleep(150)

    const unsubscribe = ns.onCurrentWindowChanged((ids, details) => {
      events.push(eventSummary(ids, details))
    })
    const unsubscribeStore = ns.tabStripStore.subscribe(() => {
      const snapshot = ns.tabStripStore.getSnapshot()
      storeSnapshots.push({
        revision: snapshot.revision,
        layoutRevision: snapshot.layoutRevision,
        ids: [...snapshot.ids],
        activeTabId: snapshot.activeTabId,
        pinnedTabIds: [...snapshot.pinnedTabIds],
      })
    })

    try {
      await runStep(
        'renderer.moveTabs',
        () => ns.moveTabs([c], { placement: { before: a } }),
        ({ after, event }) => {
          if (after.ids.indexOf(c.id) !== after.ids.indexOf(a.id) - 1) {
            fail('renderer.moveTabs did not place c before a', { after, a: a.id, c: c.id })
          }
          assertNativeCurrentWindowEvent('renderer.moveTabs', event)
        },
        { expectSingleEvent: true },
      )

      await runStep('renderer.activate', async () => await window.__browserShellBenchmark.focusTab(b.id), ({ after, event }) => {
        if (after.activeTabId !== b.id || stateFor(after, b.id)?.highlighted !== true) {
          fail('renderer.activate did not make b active', { after, b: b.id })
        }
        assertNativeCurrentWindowEvent('renderer.activate', event)
      })

      await runStep(
        'extension.chrome.tabs.highlight',
        async () => {
          const snapshot = summarizeSnapshot()
          const targetIds = [a.id, b.id]
          const targetIndices = targetIds.map((id) => snapshot.ids.indexOf(id))
          const windowId = stateFor(snapshot, a.id)?.browserWindowId
          if (!Number.isInteger(windowId) || targetIndices.some((index) => index < 0)) {
            fail('extension highlight setup could not resolve target window and indices', {
              snapshot,
              targetIds,
              targetIndices,
              windowId,
            })
          }
          const extensionTabsBefore = await callChromeTabsHighlightHarness('query', [{ windowId }])
          const expectedExtensionTabIds = targetIndices.map((targetIndex) => {
            return extensionTabsBefore.find((tab) => tab.index === targetIndex)?.id ?? null
          })
          if (expectedExtensionTabIds.some((id) => !Number.isInteger(id))) {
            fail('extension highlight setup could not map Sol tab indices to extension tab ids', {
              extensionTabsBefore,
              snapshot,
              targetIds,
              targetIndices,
              windowId,
            })
          }
          await callChromeTabsHighlightHarness('clearEvents')
          const highlightedWindow = await callChromeTabsHighlightHarness('highlight', [{
            windowId,
            tabs: targetIndices,
          }])
          const highlightedTabs = await callChromeTabsHighlightHarness('query', [{ highlighted: true, windowId }])
          const activeTabs = await callChromeTabsHighlightHarness('query', [{ active: true, windowId }])
          return {
            activeTabs,
            expectedExtensionTabIds,
            extensionTabsBefore,
            highlightedTabs,
            highlightedWindow,
            targetIds,
            targetIndices,
            windowId,
          }
        },
        ({ after, event, result }) => {
          const sortedExpectedExtensionTabIds = [...result.expectedExtensionTabIds].sort((left, right) => left - right)
          const sortedHighlightedExtensionTabIds = result.highlightedTabs
            .map((tab) => tab.id)
            .sort((left, right) => left - right)
          if (!arraysEqual(sortedHighlightedExtensionTabIds, sortedExpectedExtensionTabIds)) {
            fail('chrome.tabs.highlight did not select the requested extension tabs', {
              after,
              highlightedTabs: result.highlightedTabs,
              expectedExtensionTabIds: result.expectedExtensionTabIds,
            })
          }
          if (
            result.activeTabs.length !== 1 ||
            !result.expectedExtensionTabIds.includes(result.activeTabs[0]?.id)
          ) {
            fail('chrome.tabs.highlight did not keep one requested tab active', {
              activeTabs: result.activeTabs,
              expectedExtensionTabIds: result.expectedExtensionTabIds,
            })
          }
          const activeTargetIndex = result.expectedExtensionTabIds.indexOf(result.activeTabs[0].id)
          const expectedActiveSolTabId = result.targetIds[activeTargetIndex]
          if (after.activeTabId !== expectedActiveSolTabId) {
            fail('chrome.tabs.highlight active tab did not match Chromium query state', {
              after,
              activeTabs: result.activeTabs,
              expectedActiveSolTabId,
            })
          }
          if (stateFor(after, a.id)?.highlighted !== true || stateFor(after, b.id)?.highlighted !== true) {
            fail('chrome.tabs.highlight did not mark both requested tabs highlighted', {
              after,
              a: a.id,
              b: b.id,
              result,
            })
          }
          if (stateFor(after, c.id)?.highlighted === true || stateFor(after, d.id)?.highlighted === true) {
            fail('chrome.tabs.highlight left an unrequested tab highlighted', {
              after,
              c: c.id,
              d: d.id,
              result,
            })
          }
          const returnedTabs = Array.isArray(result.highlightedWindow?.tabs) ? result.highlightedWindow.tabs : []
          for (const extensionTabId of result.expectedExtensionTabIds) {
            const tab = returnedTabs.find((candidate) => candidate.id === extensionTabId)
            if (tab?.highlighted !== true) {
              fail('chrome.tabs.highlight returned a window without the requested highlighted tab', {
                extensionTabId,
                highlightedWindow: result.highlightedWindow,
              })
            }
          }
          assertNativeCurrentWindowEvent('extension.chrome.tabs.highlight', event)
        },
      )

      let groupId = -1
      await runStep(
        'renderer.groupTabs',
        () => {
          groupId = ns.groupTabs([a, b], { title: 'M3 Smoke', color: 'blue' })
          return groupId
        },
        ({ after, event }) => {
          if (!(groupId > 0)) fail('renderer.groupTabs did not return a native group id', { groupId })
          if (stateFor(after, a.id)?.groupId !== groupId || stateFor(after, b.id)?.groupId !== groupId) {
            fail('renderer.groupTabs did not group a and b', { after, groupId, a: a.id, b: b.id })
          }
          assertNativeCurrentWindowEvent('renderer.groupTabs', event)
        },
        { expectSingleEvent: true },
      )

      await runStep(
        'renderer.moveTabGroup',
        () => ns.moveTabGroup(groupId, 1, a),
        ({ after, event }) => {
          const groupedIds = after.states.filter((state) => state.groupId === groupId).map((state) => state.id)
          if (!groupedIds.includes(a.id) || !groupedIds.includes(b.id)) {
            fail('renderer.moveTabGroup lost group membership', { after, groupId, a: a.id, b: b.id })
          }
          assertNativeCurrentWindowEvent('renderer.moveTabGroup', event)
        },
        { expectSingleEvent: true },
      )

      await runStep(
        'renderer.deleteTabGroup',
        () => ns.deleteTabGroup(groupId, a),
        ({ after, event }) => {
          if (stateFor(after, a.id)?.groupId === groupId || stateFor(after, b.id)?.groupId === groupId) {
            fail('renderer.deleteTabGroup did not clear group membership', { after, groupId, a: a.id, b: b.id })
          }
          if (after.groups.some((group) => group.groupId === groupId)) {
            fail('renderer.deleteTabGroup left the group visible in current-window groups', { after, groupId })
          }
          assertNativeCurrentWindowEvent('renderer.deleteTabGroup', event)
        },
      )

      await runStep(
        'renderer.splitTabs.layout',
        () => ns.splitTabs(a, d, { direction: 'right' }),
        ({ before, after, event, result }) => {
          if (!(after.layoutRevision > before.layoutRevision)) {
            fail('renderer.splitTabs.layout did not advance the layout revision', { before, after, result })
          }
          if (!Array.isArray(result?.slots) || result.slots.length < 1) {
            fail('renderer.splitTabs.layout did not return a layout with slots', { after, result })
          }
          if (event.cause?.source !== 'sol' || event.cause?.label !== 'splitTabs') {
            fail('renderer.splitTabs.layout did not preserve its transaction cause', { event })
          }
        },
      )

      await runStep('renderer.setTabPinned', () => ns.setTabPinned(d, true, { preserveOrder: true }), ({ after }) => {
        if (!after.pinnedIds.includes(d.id) || stateFor(after, d.id)?.pinned !== true) {
          fail('renderer.setTabPinned did not pin d', { after, d: d.id })
        }
      })

      await runStep(
        'renderer.promoteDetachedTab',
        () => {
          const detached = ns.create({
            url: 'about:blank',
            detached: true,
            initiallyHidden: true,
            initialHydration: 'identity',
          })
          const promoted = ns.promoteDetachedTab(detached, {
            active: false,
            index: summarizeSnapshot().ids.length,
            cause: { source: 'sol', label: 'm3.current-window-event-smoke.promote-detached' },
          })
          return { id: promoted.tab.id }
        },
        ({ before, after, event, result }) => {
          if (before.ids.includes(result.id) || !after.ids.includes(result.id)) {
            fail('renderer.promoteDetachedTab did not add the detached tab to the current window', {
              before,
              after,
              result,
            })
          }
          if (stateFor(after, result.id)?.highlighted === true) {
            fail('renderer.promoteDetachedTab unexpectedly highlighted a background promote', { after, result })
          }
          if (
            event.cause?.source !== 'sol' ||
            event.cause?.label !== 'm3.current-window-event-smoke.promote-detached'
          ) {
            fail('renderer.promoteDetachedTab did not preserve its explicit operation cause', { event })
          }
        },
      )

      await runStep(
        'renderer.adoptDetachedTab',
        () => {
          const detached = ns.create({
            url: 'about:blank',
            detached: true,
            initiallyHidden: true,
            initialHydration: 'identity',
          })
          const adopted = ns.adoptTabsIntoCurrentWindow([detached], {
            index: summarizeSnapshot().ids.length,
            cause: { source: 'sol', label: 'm3.current-window-event-smoke.adopt-detached' },
          })
          return {
            adoptedIds: adopted.handles.map((handle) => handle.id),
            id: detached.id,
            snapshotIds: adopted.snapshot.ids,
          }
        },
        ({ before, after, event, result }) => {
          if (before.ids.includes(result.id) || !after.ids.includes(result.id)) {
            fail('renderer.adoptDetachedTab did not add the detached tab to the current window', {
              before,
              after,
              result,
            })
          }
          if (!result.adoptedIds.includes(result.id) || !result.snapshotIds.includes(result.id)) {
            fail('renderer.adoptDetachedTab did not return the adopted tab in its result snapshot', {
              after,
              result,
            })
          }
          if (stateFor(after, result.id)?.highlighted === true) {
            fail('renderer.adoptDetachedTab unexpectedly highlighted a background adoption', { after, result })
          }
          assertNativeCurrentWindowEvent('renderer.adoptDetachedTab', event)
        },
      )

      await runStep(
        'renderer.closeTabs.fast',
        async () => await ns.closeTabs([b], {
          chromePhase: 'fast-if-no-beforeunload',
          snapshotMode: 'full',
          nextActiveTab: a,
          cause: { source: 'sol', label: 'm3.current-window-event-smoke.close' },
        }),
        ({ after, result, event }) => {
          if (after.ids.includes(b.id) || !result.closedTabIds?.includes(b.id)) {
            fail('renderer.closeTabs.fast did not close b', { after, result, b: b.id })
          }
          if (
            event.cause?.source !== 'sol' ||
            event.cause?.label !== 'm3.current-window-event-smoke.close'
          ) {
            fail('renderer.closeTabs.fast did not preserve its explicit operation cause', { event })
          }
        },
      )

      await runStep(
        'nativeBrowser.setPinned.false',
        () => nativeBrowser.setPinned({ tabId: browserTabIdFor(summarizeSnapshot(), d.id), value: false }),
        ({ after }) => {
          if (after.pinnedIds.includes(d.id) || stateFor(after, d.id)?.pinned === true) {
            fail('nativeBrowser.setPinned(false) did not unpin d', { after, d: d.id })
          }
        },
      )

      await runStep(
        'nativeBrowser.move',
        () => nativeBrowser.move({ tabId: browserTabIdFor(summarizeSnapshot(), c.id), index: 0 }),
        ({ after, event }) => {
          if (after.ids.indexOf(c.id) !== 0) {
            fail('nativeBrowser.move did not place c at the start', { after, c: c.id })
          }
          assertNativeCurrentWindowEvent('nativeBrowser.move', event)
        },
      )

      let nativeFacadeGroupId = -1
      await runStep(
        'nativeBrowser.groupTabs',
        async () => {
          const snapshot = summarizeSnapshot()
          const group = await nativeBrowser.groupTabs({
            groupKey: 'm3-native-browser-facade',
            tabIds: [browserTabIdFor(snapshot, a.id), browserTabIdFor(snapshot, c.id)],
            title: 'M3 Native Facade',
            color: 'green',
          })
          nativeFacadeGroupId = group?.id ?? -1
          return group
        },
        ({ after }) => {
          if (!(nativeFacadeGroupId > 0)) {
            fail('nativeBrowser.groupTabs did not return a group id', { nativeFacadeGroupId })
          }
          if (stateFor(after, a.id)?.groupId !== nativeFacadeGroupId || stateFor(after, c.id)?.groupId !== nativeFacadeGroupId) {
            fail('nativeBrowser.groupTabs did not group a and c', {
              after,
              nativeFacadeGroupId,
              a: a.id,
              c: c.id,
            })
          }
        },
      )

      await runStep(
        'nativeBrowser.updateGroup',
        () => nativeBrowser.updateGroup({
          groupKey: 'm3-native-browser-facade',
          title: 'M3 Native Facade Updated',
        }),
        ({ after, event }) => {
          const group = after.groups.find((candidate) => candidate.groupId === nativeFacadeGroupId)
          if (group?.title !== 'M3 Native Facade Updated') {
            fail('nativeBrowser.updateGroup did not update the group title', {
              after,
              nativeFacadeGroupId,
            })
          }
          assertNativeCurrentWindowEvent('nativeBrowser.updateGroup', event)
        },
      )

      await runStep(
        'nativeBrowser.ungroupTabs',
        () => nativeBrowser.ungroupTabs({ groupKey: 'm3-native-browser-facade' }),
        ({ after }) => {
          if (stateFor(after, a.id)?.groupId === nativeFacadeGroupId || stateFor(after, c.id)?.groupId === nativeFacadeGroupId) {
            fail('nativeBrowser.ungroupTabs did not clear group membership', {
              after,
              nativeFacadeGroupId,
              a: a.id,
              c: c.id,
            })
          }
        },
      )

      await runStep(
        'nativeBrowser.close',
        () => nativeBrowser.close({ tabId: browserTabIdFor(summarizeSnapshot(), c.id) }),
        ({ after, result, event }) => {
          if (after.ids.includes(c.id) || result !== true) {
            fail('nativeBrowser.close did not close c', { after, result, c: c.id })
          }
          if (
            event.cause?.source !== 'sol' ||
            event.cause?.label !== 'browserShell.nativeBrowser.close'
          ) {
            fail('nativeBrowser.close did not preserve its explicit operation cause', { event })
          }
        },
      )
    } finally {
      unsubscribe()
      unsubscribeStore()
    }

    const revisions = events.map((event) => event.revision)
    for (let index = 1; index < revisions.length; index += 1) {
      if (revisions[index] <= revisions[index - 1]) {
        fail('current-window event revisions are not strictly monotonic', { revisions, events })
      }
    }

    return {
      setupIds: { a: a.id, b: b.id, c: c.id, d: d.id },
      steps,
      events,
      storeSnapshots,
      finalSnapshot: summarizeSnapshot(),
    }
  }})(${JSON.stringify(extensionHarnessUrl)})`
}

if (process.platform !== 'darwin') {
  test('Sol current-window events stay fresh and ordered across webContents tab mutations', { skip: 'macOS local Electron smoke only' }, () => {})
} else {
  test('Sol current-window events stay fresh and ordered across webContents tab mutations', { timeout: 300_000 }, async () => {
    const electronPath = discoverElectronPath()
    const userDataDir = await mkdtemp(join(tmpdir(), 'sol-current-window-events-e2e-'))
    const extensionPath = await createChromeTabsHighlightExtension(userDataDir)
    await seedAuthenticatedSolProfile(userDataDir, 'current_window_events')

    const cdpPort = 24800 + Math.floor(Math.random() * 1000)
    const vitePort = 52800 + Math.floor(Math.random() * 1000)
    const app = launchSol({ electronPath, userDataDir, cdpPort, vitePort, extensionPath })
    let hostClient = null

    try {
      const hostTarget = await waitForTarget(
        cdpPort,
        (target) => target.type === 'page' && (
          String(target.url).includes(`127.0.0.1:${vitePort}`) ||
          String(target.url).includes(`localhost:${vitePort}`)
        ),
        APP_READY_TIMEOUT_MS,
        'Sol host target',
      )
      hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
      await waitForCurrentWindowBridge(hostClient)

      const result = await hostClient.evaluate(currentWindowSmokeScript(`http://localhost:${vitePort}/`), { awaitPromise: true })
      assert.equal(result.steps.length, 17, 'smoke should cover every planned current-window operation')
      assert.ok(result.events.length >= 17, 'each operation should dispatch at least one current-window event')
      assert.ok(result.storeSnapshots.length >= 17, 'tab-strip store should observe the current-window revisions')
      assert.equal(result.finalSnapshot.validation.valid, true, 'native tab model should remain valid')
    } catch (error) {
      const output = app.output()
      error.message += `\n\n--- Sol stdout tail ---\n${output.stdout.slice(-12_000)}\n--- Sol stderr tail ---\n${output.stderr.slice(-12_000)}`
      throw error
    } finally {
      hostClient?.close()
      await stopSol(app)
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
}
