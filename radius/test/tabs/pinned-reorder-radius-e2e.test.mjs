/* global process */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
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
const APP_READY_TIMEOUT_MS = 180_000
const COMMAND_TIMEOUT_MS = 30_000
const CHROMIUM_UNSAFE_PORTS = new Set([6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080])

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
    const electronPath = parseMakeEnvOutput(make.stdout).get('LOCAL_ELECTRON_EXEC_PATH')
    if (electronPath) return electronPath
  }
  throw new Error(`Unable to discover local Electron path:\n${make.stderr || make.stdout}`)
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

async function seedAuthenticatedRadiusProfile(userDataDir) {
  const now = Date.now()
  const sessionId = 'sess_pinned_reorder_e2e'
  const accessToken = [
    base64UrlJson({ alg: 'none', typ: 'JWT' }),
    base64UrlJson({ exp: Math.floor(now / 1000) + 3600, sid: sessionId }),
    'signature',
  ].join('.')
  await writeFile(join(userDataDir, 'native-nux-startup-state.json'), JSON.stringify({
    version: 1,
    startedAtMs: now - 10_000,
    completedAtMs: now - 9_000,
  }))
  await writeFile(join(userDataDir, 'workos-auth-session.json'), JSON.stringify({
    session: {
      accessToken,
      refreshToken: 'refresh_pinned_reorder_e2e',
      user: {
        id: 'user_pinned_reorder_e2e',
        email: 'pinned-reorder@example.test',
        firstName: 'Pinned',
        lastName: 'Reorder',
      },
      sessionId,
      expiresAt: now + 3600_000,
    },
    pkce: null,
  }))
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

function launchRadius({ electronPath, userDataDir, cdpPort, vitePort }) {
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
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([
      { scheme: 'radius', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    ]),
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_WORKOS_CLIENT_ID: 'client_test_pinned_reorder',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    INSPECTOR_API_BASE_URL: 'http://localhost:3090',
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
  return { child, output: () => ({ stdout, stderr }) }
}

async function stopRadius(app) {
  if (!app?.child?.pid) return
  try {
    process.kill(-app.child.pid, 'SIGTERM')
  } catch {
    try { app.child.kill('SIGTERM') } catch { /* Already exited. */ }
  }
  await sleep(2000)
  try {
    process.kill(-app.child.pid, 'SIGKILL')
  } catch {
    try { app.child.kill('SIGKILL') } catch { /* Already exited. */ }
  }
}

async function waitFor(hostClient, expression, label, timeoutMs = 30_000) {
  const startedAt = Date.now()
  let lastValue = null
  while (Date.now() - startedAt < timeoutMs) {
    lastValue = await hostClient.evaluate(expression)
    if (lastValue) return lastValue
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}; last value: ${JSON.stringify(lastValue)}`)
}

async function waitForNativeGroupOrder(hostClient, groupId, expectedOrder, label, timeoutMs = 30_000) {
  const startedAt = Date.now()
  let actualOrder = []
  while (Date.now() - startedAt < timeoutMs) {
    actualOrder = await hostClient.evaluate(`window.webContents.getCurrentWindowSnapshot().states
      .filter((state) => state.groupId === ${groupId})
      .map((state) => state.id)`)
    if (JSON.stringify(actualOrder) === JSON.stringify(expectedOrder)) return actualOrder
    await sleep(100)
  }
  const rapidDebug = await hostClient.evaluate(`({
    events: (window.__rapidPointerEvents ?? []).slice(-80),
  })`)
  throw new Error(
    `Timed out waiting for ${label}; expected ${JSON.stringify(expectedOrder)}, got ${JSON.stringify(actualOrder)}; debug ${JSON.stringify(rapidDebug)}`,
  )
}

async function waitForDomGroupOrder(hostClient, groupDomId, expectedOrder, label, timeoutMs = 30_000) {
  const startedAt = Date.now()
  let actualOrder = []
  while (Date.now() - startedAt < timeoutMs) {
    actualOrder = await hostClient.evaluate(`Array.from(document.querySelectorAll(
      '.tabs-sidebar__pinned-groups-section '
        + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(${JSON.stringify(groupDomId)}) + '"] '
        + '.tabs-sidebar__tab[data-tab-id]'
    )).map((element) => Number(element.dataset.tabId))`)
    if (JSON.stringify(actualOrder) === JSON.stringify(expectedOrder)) return actualOrder
    await sleep(100)
  }
  throw new Error(
    `Timed out waiting for ${label}; expected ${JSON.stringify(expectedOrder)}, got ${JSON.stringify(actualOrder)}`,
  )
}

async function waitForStablePinnedGroupGeometry(hostClient, groupDomId) {
  await hostClient.evaluate('delete window.__pinnedGroupGeometrySignature')
  await waitFor(hostClient, `(() => {
    const rows = Array.from(document.querySelectorAll(
      '.tabs-sidebar__pinned-groups-section '
        + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(${JSON.stringify(groupDomId)}) + '"]',
    )).filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    });
    const section = rows[0]?.closest('.tabs-sidebar__pinned-groups-section');
    if (!section) return false;
    const rect = section.getBoundingClientRect();
    const signature = JSON.stringify({
      bottom: Math.round(rect.bottom * 10) / 10,
      height: Math.round(rect.height * 10) / 10,
      rowCount: rows.length,
      top: Math.round(rect.top * 10) / 10,
    });
    const stable = window.__pinnedGroupGeometrySignature === signature;
    window.__pinnedGroupGeometrySignature = signature;
    return stable;
  })()`, 'stable pinned group geometry')
}

function pageUrl(label) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>${label}</title><body>${label}</body>`)}`
}

function moveItem(order, sourceId, targetIndex) {
  const next = order.filter((id) => id !== sourceId)
  next.splice(targetIndex, 0, sourceId)
  return next
}

async function dispatchDrag(hostClient, points) {
  const [start, ...rest] = points
  await hostClient.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: start.x, y: start.y, button: 'none',
  })
  await hostClient.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: start.x, y: start.y, button: 'left', buttons: 1, clickCount: 1,
  })
  for (const point of rest) {
    await hostClient.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: point.x, y: point.y, button: 'left', buttons: 1,
    })
    await sleep(12)
  }
  const end = points.at(-1)
  await hostClient.evaluate('window.__pinnedReorderProbe.markRelease()')
  await hostClient.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: end.x, y: end.y, button: 'left', buttons: 0, clickCount: 1,
  })
}

function interpolate(start, end, steps = 24) {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const ratio = index / steps
    return {
      x: start.x + (end.x - start.x) * ratio,
      y: start.y + (end.y - start.y) * ratio,
    }
  })
}

async function installProbe(hostClient) {
  await hostClient.evaluate(`(() => {
    window.__pinnedReorderProbe = (() => {
      let state = null;
      const visible = (element) => {
        if (!element) return false;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden'
          && Number(style.opacity) > 0.01 && rect.width > 0 && rect.height > 0;
      };
      const pinnedOrder = () => Array.from(
        document.querySelectorAll('.tabs-sidebar__pinned-tab[data-tab-id]'),
        (element) => Number(element.dataset.tabId),
      );
      const groupOrder = (groupDomId) => groupDomId
        ? Array.from(
            document.querySelectorAll(
              '.tabs-sidebar__pinned-groups-section '
                + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(groupDomId) + '"]',
            ),
          )
            .filter((element) => {
              const rect = element.getBoundingClientRect();
              const style = getComputedStyle(element);
              return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
            })
            .map((element) => element.textContent.replace(/\\s+/g, ' ').trim())
        : [];
      const snapshot = () => {
        if (!state) return;
        const sourceSelector = [
          '.tabs-sidebar__pinned-tab[data-tab-id="' + state.tabId + '"]',
          '.tabs-sidebar__tab[data-tab-id="' + state.tabId + '"]',
        ].join(',');
        const source = document.querySelector(sourceSelector);
        const ghost = document.querySelector(
          '.tabs-sidebar__drag-ghost[data-tab-id="' + state.tabId + '"]',
        );
        const pinned = Array.from(document.querySelectorAll('.tabs-sidebar__pinned-tab[data-tab-id]'));
        state.frames.push({
          at: performance.now(),
          released: state.releaseAt !== null,
          sourceVisible: visible(source),
          ghostVisible: visible(ghost),
          ghostPresent: Boolean(ghost),
          groupOrder: groupOrder(state.groupDomId),
          pinnedOrder: pinnedOrder(),
          pinned: pinned.map((element) => {
            const style = getComputedStyle(element);
            return {
              animationCount: element.getAnimations().length,
              id: Number(element.dataset.tabId),
              opacity: style.opacity,
              transitionProperty: style.transitionProperty,
              inlineTransform: element.style.transform,
              runtimeTransform: element.dataset.sidebarPinnedRuntimeTransform || null,
              runtimeCleanupToken: element.dataset.sidebarPinnedRuntimeCleanupToken || null,
            };
          }),
        });
        state.raf = requestAnimationFrame(snapshot);
      };
      return {
        start(tabId, groupId = null, groupDomId = null) {
          if (state?.raf) cancelAnimationFrame(state.raf);
          state = {
            tabId,
            groupId,
            groupDomId,
            frames: [],
            events: [],
            releaseAt: null,
            raf: 0,
            unsubscribe: null,
          };
          state.unsubscribe = window.webContents.onCurrentWindowSnapshotChanged((next) => {
            state.events.push({
              at: performance.now(),
              ids: [...next.ids],
              pinnedOrder: next.states.filter((item) => item.pinned).map((item) => item.id),
              highlightedIds: next.states.filter((item) => item.highlighted).map((item) => item.id),
              revision: next.revision,
            });
          });
          snapshot();
          return true;
        },
        markRelease() {
          if (state) state.releaseAt = performance.now();
        },
        stop() {
          if (!state) return null;
          cancelAnimationFrame(state.raf);
          state.unsubscribe?.();
          const native = window.webContents.getCurrentWindowSnapshot();
          const result = {
            tabId: state.tabId,
            frames: state.frames,
            events: state.events,
            releaseAt: state.releaseAt,
            finalGroupDomOrder: groupOrder(state.groupDomId),
            finalNativeGroupOrder: state.groupId === null
              ? []
              : native.states.filter((item) => item.groupId === state.groupId).map((item) => item.id),
            finalDomOrder: pinnedOrder(),
            finalNativeOrder: native.states.filter((item) => item.pinned).map((item) => item.id),
            finalHighlightedIds: native.states.filter((item) => item.highlighted).map((item) => item.id),
          };
          state = null;
          return result;
        },
      };
    })();
    return true;
  })()`)
}

async function dragGeometry(hostClient, sourceId, targetId, direction) {
  return await hostClient.evaluate(`(() => {
    const source = document.querySelector('[data-tab-id="${sourceId}"]:not(.tabs-sidebar__drag-ghost)');
    const target = document.querySelector('.tabs-sidebar__pinned-tab[data-tab-id="${targetId}"]');
    if (!source || !target) return null;
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    return {
      start: { x: sourceRect.left + sourceRect.width / 2, y: sourceRect.top + sourceRect.height / 2 },
      end: {
        x: ${JSON.stringify(direction)} === 'left'
          ? targetRect.left + 3
          : ${JSON.stringify(direction)} === 'append'
            ? targetRect.right + targetRect.width / 2
            : targetRect.right - 3,
        y: targetRect.top + targetRect.height / 2,
      },
    };
  })()`)
}

async function pinnedGroupBottomDragGeometry(hostClient, sourceId, groupDomId) {
  return await hostClient.evaluate(`(() => {
    const source = document.querySelector('[data-tab-id="${sourceId}"]:not(.tabs-sidebar__drag-ghost)');
    const rows = Array.from(document.querySelectorAll(
      '.tabs-sidebar__pinned-groups-section '
        + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(${JSON.stringify(groupDomId)}) + '"]',
    )).filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    });
    const target = rows.at(-1);
    if (!source || !target) return null;
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    return {
      start: { x: sourceRect.left + sourceRect.width / 2, y: sourceRect.top + sourceRect.height / 2 },
      end: { x: targetRect.left + targetRect.width / 2, y: targetRect.bottom - 2 },
    };
  })()`)
}

async function tabToTabDragGeometry(
  hostClient,
  sourceId,
  targetId,
  targetEdge = 'center',
  sourceGroupDomId = null,
  targetGroupDomId = null,
) {
  return await hostClient.evaluate(`(() => {
    const groupTabSelector = (groupDomId, tabId) =>
      '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(groupDomId) + '"] '
        + '.tabs-sidebar__tab[data-tab-id="' + tabId + '"]';
    const sourceGroupDomId = ${JSON.stringify(sourceGroupDomId)};
    const targetGroupDomId = ${JSON.stringify(targetGroupDomId)};
    const source = document.querySelector(sourceGroupDomId
      ? groupTabSelector(sourceGroupDomId, ${sourceId})
      : '.tabs-sidebar [data-tab-id="${sourceId}"]:not(.tabs-sidebar__drag-ghost)');
    const target = document.querySelector(targetGroupDomId
      ? groupTabSelector(targetGroupDomId, ${targetId})
      : '.tabs-sidebar [data-tab-id="${targetId}"]:not(.tabs-sidebar__drag-ghost)');
    if (!source || !target) return null;
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetEdge = ${JSON.stringify(targetEdge)};
    return {
      start: { x: sourceRect.left + sourceRect.width / 2, y: sourceRect.top + sourceRect.height / 2 },
      end: {
        x: targetRect.left + targetRect.width / 2,
        y: targetEdge === 'top'
          ? targetRect.top + targetRect.height * 0.25
          : targetEdge === 'bottom'
            ? targetRect.bottom - targetRect.height * 0.25
            : targetRect.top + targetRect.height / 2,
      },
    };
  })()`)
}

async function runRapidGroupReorderAndExit(hostClient, {
  groupDomId,
  groupId,
  groupTabIds,
  normalTargetId,
}) {
  await hostClient.evaluate(`(() => {
    window.__rapidPointerEvents = [];
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      window.addEventListener(type, (event) => {
        const tab = event.target?.closest?.('[data-tab-id]');
        window.__rapidPointerEvents.push({
          at: performance.now(),
          tabId: tab ? Number(tab.dataset.tabId) : null,
          type,
          x: event.clientX,
          y: event.clientY,
        });
      }, { capture: true });
    }
    return true;
  })()`)
  let expectedGroupOrder = [...groupTabIds]
  const groupLabelsById = new Map(await hostClient.evaluate(`Array.from(document.querySelectorAll(
    '.tabs-sidebar__pinned-groups-section '
      + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(${JSON.stringify(groupDomId)}) + '"]',
  )).map((row) => {
    const tab = row.querySelector('.tabs-sidebar__tab[data-tab-id]');
    return [Number(tab?.dataset.tabId), row.textContent.replace(/\\s+/g, ' ').trim()];
  })`))
  const sourceId = expectedGroupOrder[0]
  for (let index = 0; index < 4; index += 1) {
    const moveToBottom = index % 2 === 0
    const targetId = moveToBottom ? expectedGroupOrder.at(-1) : expectedGroupOrder[0]
    const geometry = await tabToTabDragGeometry(
      hostClient,
      sourceId,
      targetId,
      moveToBottom ? 'bottom' : 'top',
      groupDomId,
      groupDomId,
    )
    assert.ok(geometry, `missing rapid group reorder geometry for tab ${sourceId}`)
    await hostClient.evaluate(
      `window.__pinnedReorderProbe.start(${sourceId}, ${groupId}, ${JSON.stringify(groupDomId)})`,
    )
    await dispatchDrag(hostClient, interpolate(geometry.start, geometry.end, 20))
    expectedGroupOrder = moveToBottom
      ? [...expectedGroupOrder.filter((id) => id !== sourceId), sourceId]
      : [sourceId, ...expectedGroupOrder.filter((id) => id !== sourceId)]
    await waitForNativeGroupOrder(
      hostClient,
      groupId,
      expectedGroupOrder,
      `rapid native group reorder ${index + 1}`,
    )
    await waitForDomGroupOrder(
      hostClient,
      groupDomId,
      expectedGroupOrder,
      `rapid DOM group reorder ${index + 1}`,
    )
    await waitFor(
      hostClient,
      `document.querySelectorAll('.tabs-sidebar__drag-ghost').length === 0 &&
        document.querySelectorAll(
          '[data-sidebar-runtime-projection-transform="true"], '
            + '[data-sidebar-pinned-runtime-transform="true"], '
            + '[data-reordering="true"]'
        ).length === 0 &&
        Array.from(document.querySelectorAll('.tabs-sidebar__group-row'))
          .every((element) => element.getAnimations().length === 0)`,
      `rapid group reorder handoff ${index + 1}`,
    )
    const result = await hostClient.evaluate('window.__pinnedReorderProbe.stop()')
    assertGroupReleaseHandoff(
      result,
      expectedGroupOrder.map((tabId) => groupLabelsById.get(tabId)),
      `rapid group reorder ${index + 1}`,
    )
    await sleep(8)
  }

  const exitGeometry = await tabToTabDragGeometry(
    hostClient,
    sourceId,
    normalTargetId,
    'top',
    groupDomId,
  )
  assert.ok(exitGeometry, `missing group-exit geometry for tab ${sourceId}`)
  await dispatchDrag(hostClient, interpolate(exitGeometry.start, exitGeometry.end, 32))
  await waitFor(
    hostClient,
    `window.webContents.getCurrentWindowSnapshot().states
      .find((state) => state.id === ${sourceId})?.groupId === -1`,
    'grouped tab native exit',
  )
  // The native commit lands before the ghost finishes its 180ms landing
  // animation (finishCommittedSidebarGhostLanding unmounts it only after
  // animation.finished). Poll for settle like the reorder loop does instead
  // of racing a fixed sleep against the frame cadence.
  await waitFor(
    hostClient,
    `document.querySelectorAll('.tabs-sidebar__drag-ghost').length === 0 &&
      document.querySelectorAll(
        '[data-sidebar-runtime-projection-transform="true"], '
          + '[data-sidebar-pinned-runtime-transform]'
      ).length === 0`,
    'grouped tab exit ghost landing',
  )

  const settled = await hostClient.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll(
      '.tabs-sidebar__pinned-groups-section '
        + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(${JSON.stringify(groupDomId)}) + '"]',
    )).filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    });
    const rects = rows.map((row) => row.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    const gaps = rects.slice(1).map((rect, index) => rect.top - rects[index].bottom);
    return {
      ghostCount: document.querySelectorAll('.tabs-sidebar__drag-ghost').length,
      groupIds: window.webContents.getCurrentWindowSnapshot().states
        .filter((state) => state.groupId === ${groupId})
        .map((state) => state.id),
      maxGap: gaps.length > 0 ? Math.max(...gaps) : 0,
      runtimeOwnerCount: document.querySelectorAll(
        '[data-sidebar-runtime-projection-transform="true"], [data-sidebar-pinned-runtime-transform]',
      ).length,
    };
  })()`)
  assert.deepEqual(
    settled.groupIds,
    expectedGroupOrder.filter((id) => id !== sourceId),
    'native group membership should exclude the exited tab',
  )
  assert.ok(settled.maxGap <= 6, `settled group rows must be compact: ${JSON.stringify(settled)}`)
  assert.equal(settled.ghostCount, 0, `drag ghost must settle: ${JSON.stringify(settled)}`)
  assert.equal(settled.runtimeOwnerCount, 0, `runtime transforms must settle: ${JSON.stringify(settled)}`)
}

function assertGroupReleaseHandoff(result, expectedLabels, label) {
  const prematureReleaseCleanup = result.frames.find((frame) => (
    frame.released &&
    !frame.ghostPresent &&
    JSON.stringify(frame.groupOrder) !== JSON.stringify(expectedLabels)
  ))
  assert.equal(
    prematureReleaseCleanup,
    undefined,
    `${label} preview must remain mounted until the committed DOM order is visible: ${JSON.stringify({
      expectedLabels,
      frame: prematureReleaseCleanup,
    })}`,
  )
}

function assertVisualHandoff(result, expectedOrder, initialOrder, { expectOrderChange }) {
  assert.ok(result.frames.length >= 3, 'drag should record multiple animation frames')
  assert.ok(result.frames.some((frame) => frame.ghostPresent), 'drag should mount the renderer ghost')

  const missingRepresentation = result.frames.find((frame) => !frame.sourceVisible && !frame.ghostVisible)
  assert.equal(missingRepresentation, undefined, `source and ghost must never both disappear: ${JSON.stringify(missingRepresentation)}`)

  const opacityTransition = result.frames.flatMap((frame) => frame.pinned).find((tab) => (
    tab.transitionProperty.split(',').map((value) => value.trim()).includes('opacity')
  ))
  assert.equal(opacityTransition, undefined, `pinned tabs must not transition opacity: ${JSON.stringify(opacityTransition)}`)

  const finalFrame = result.frames.at(-1)
  assert.equal(finalFrame.ghostPresent, false, 'drag ghost should be removed after commit')
  assert.equal(finalFrame.sourceVisible, true, 'committed tab should be visible after commit')
  assert.deepEqual(result.finalDomOrder, expectedOrder, 'renderer order should match the requested drop')
  assert.deepEqual(result.finalNativeOrder, expectedOrder, 'renderer order should match Chromium TabStripModel')
  assert.ok(result.finalHighlightedIds.includes(result.tabId), 'dragged tab should remain highlighted')

  const staleRuntimeTransform = finalFrame.pinned.find((tab) => (
    tab.inlineTransform || tab.runtimeTransform || tab.runtimeCleanupToken
  ))
  assert.equal(staleRuntimeTransform, undefined, `runtime transforms must be gone after commit: ${JSON.stringify(staleRuntimeTransform)}`)

  const orderEvents = result.events.filter((event) => (
    JSON.stringify(event.pinnedOrder) !== JSON.stringify(initialOrder)
  ))
  if (expectOrderChange) {
    assert.ok(orderEvents.length >= 1, 'Chromium should publish the committed pinned order')
    assert.ok(orderEvents.every((event) => (
      JSON.stringify(event.pinnedOrder) === JSON.stringify(expectedOrder)
    )), `native events must never publish an intermediate or snap-back order: ${JSON.stringify(orderEvents)}`)
  } else {
    assert.equal(orderEvents.length, 0, `no-op drag must not publish a different native order: ${JSON.stringify(orderEvents)}`)
  }

  const firstCommittedFrame = result.frames.findIndex((frame) => (
    frame.released && JSON.stringify(frame.pinnedOrder) === JSON.stringify(expectedOrder)
  ))
  assert.notEqual(firstCommittedFrame, -1, 'renderer should adopt the acknowledged order after release')
  const snapBack = result.frames.slice(firstCommittedFrame).find((frame) => (
    JSON.stringify(frame.pinnedOrder) !== JSON.stringify(expectedOrder)
  ))
  assert.equal(snapBack, undefined, `renderer must not return to an older DOM order: ${JSON.stringify(snapBack)}`)

  const postCommitLayoutAnimation = result.frames.slice(firstCommittedFrame).flatMap(
    (frame) => frame.pinned.map((tab) => ({ at: frame.at, ...tab })),
  ).find((tab) => tab.animationCount > 0)
  assert.equal(
    postCommitLayoutAnimation,
    undefined,
    `the committed pinned order must not start a second tile animation: ${JSON.stringify(postCommitLayoutAnimation)}`,
  )
}

async function runPinnedDrag(hostClient, { sourceId, targetIndex, noOp = false }) {
  const initialOrder = await hostClient.evaluate(`Array.from(
    document.querySelectorAll('.tabs-sidebar__pinned-tab[data-tab-id]'),
    (element) => Number(element.dataset.tabId),
  )`)
  const expectedOrder = noOp ? initialOrder : moveItem(initialOrder, sourceId, targetIndex)
  const targetId = noOp
    ? sourceId
    : initialOrder[Math.min(targetIndex, initialOrder.length - 1)]
  const direction = targetIndex >= initialOrder.length
    ? 'append'
    : targetIndex < initialOrder.indexOf(sourceId) ? 'left' : 'right'
  const geometry = await dragGeometry(hostClient, sourceId, targetId, direction)
  assert.ok(geometry, `missing drag geometry for ${sourceId} -> ${targetId}`)

  await hostClient.evaluate(`window.__pinnedReorderProbe.start(${sourceId})`)
  const points = noOp
    ? [
        geometry.start,
        { x: geometry.start.x + 10, y: geometry.start.y },
        geometry.start,
      ]
    : interpolate(geometry.start, geometry.end)
  await dispatchDrag(hostClient, points)
  await sleep(450)
  const result = await hostClient.evaluate('window.__pinnedReorderProbe.stop()')
  assertVisualHandoff(result, expectedOrder, initialOrder, { expectOrderChange: !noOp })
  return result
}

async function runNormalIntoPinnedGroupBottom(hostClient, {
  groupDomId,
  groupId,
  initialGroupLabels,
  initialGroupOrder,
  sourceLabel,
  sourceId,
}) {
  const geometry = await pinnedGroupBottomDragGeometry(hostClient, sourceId, groupDomId)
  assert.ok(geometry, `missing pinned group drag geometry for ${sourceId} -> ${groupDomId}`)
  const expectedLabels = [...initialGroupLabels, sourceLabel]
  const expectedOrder = [...initialGroupOrder, sourceId]

  await hostClient.evaluate(
    `window.__pinnedReorderProbe.start(${sourceId}, ${groupId}, ${JSON.stringify(groupDomId)})`,
  )
  await dispatchDrag(hostClient, interpolate(geometry.start, geometry.end, 36))
  await sleep(450)
  const result = await hostClient.evaluate('window.__pinnedReorderProbe.stop()')
  const groupOrderTransitions = []
  for (const frame of result.frames) {
    const previous = groupOrderTransitions.at(-1)
    if (JSON.stringify(previous?.groupOrder) !== JSON.stringify(frame.groupOrder)) {
      groupOrderTransitions.push({
        groupOrder: frame.groupOrder,
        released: frame.released,
      })
    }
  }

  const previewedBottom = result.frames.some((frame) => (
    JSON.stringify(frame.groupOrder) === JSON.stringify(expectedLabels)
  ))
  assert.equal(
    previewedBottom,
    true,
    `drag preview should expose the requested bottom group slot: ${JSON.stringify({
      expectedLabels,
      finalGroupDomOrder: result.finalGroupDomOrder,
      finalNativeGroupOrder: result.finalNativeGroupOrder,
      groupOrderTransitions,
    })}`,
  )
  assertGroupReleaseHandoff(result, expectedLabels, 'group insertion')
  assert.deepEqual(result.finalGroupDomOrder, expectedLabels, 'renderer group order should match the preview')
  assert.deepEqual(result.finalNativeGroupOrder, expectedOrder, 'TabStripModel group order should match the preview')
  return result
}

test('pinned tab drag handoff never flashes, snaps back, or diverges from TabStripModel', {
  timeout: 240_000,
}, async () => {
  const electronPath = discoverElectronPath()
  const userDataDir = await mkdtemp(join(tmpdir(), 'radius-pinned-reorder-e2e-'))
  const cdpPort = uniquePort(48600)
  const vitePort = uniquePort(5480)
  await seedAuthenticatedRadiusProfile(userDataDir)
  const app = launchRadius({ electronPath, userDataDir, cdpPort, vitePort })
  let hostClient = null
  let artifactPath = null

  try {
    await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`, APP_READY_TIMEOUT_MS)
    const hostTarget = await waitForTarget(
      cdpPort,
      (target) => target.type === 'page' && target.url.includes(`localhost:${vitePort}`),
      APP_READY_TIMEOUT_MS,
    )
    hostClient = new CdpClient(hostTarget.webSocketDebuggerUrl)
    await hostClient.send('Runtime.enable')
    await hostClient.send('Page.enable')
    await waitFor(hostClient, 'Boolean(window.__browserShellBenchmark && window.webContents)', 'Radius tab bridge')

    const labels = [
      'Pinned A',
      'Pinned B',
      'Pinned C',
      'Pinned D',
      'Normal E',
      'Group A',
      'Group B',
      'Group C',
      'Outside Group',
      'Normal Exit Target A',
      'Normal Exit Target B',
    ]
    const opened = await hostClient.evaluate(
      `window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: pageUrl(labels[0]),
        backgroundUrls: labels.slice(1).map(pageUrl),
        forceNewActive: true,
        timeoutMs: 60_000,
      })})`,
      { awaitPromise: true },
    )
    const tabIds = [opened.activeTabId, ...opened.backgroundTabIds]
    assert.equal(tabIds.length, labels.length)
    const pinnedIds = tabIds.slice(0, 4)

    await hostClient.evaluate(`(() => {
      const desiredIds = ${JSON.stringify(pinnedIds)};
      const handles = window.webContents.getAll({ adopt: true });
      const byId = new Map(handles.map((handle) => [handle.id, handle]));
      const desired = desiredIds.map((id) => byId.get(id));
      if (desired.some((handle) => !handle)) throw new Error('Missing native tab handle');
      for (const handle of desired) {
        window.webContents.setTabPinned(handle, true, { preserveOrder: true });
      }
      window.webContents.setTabPinned(desired[0], true, { order: desired });
      return true;
    })()`)
    await waitFor(
      hostClient,
      `JSON.stringify(Array.from(
        document.querySelectorAll('.tabs-sidebar__pinned-tab[data-tab-id]'),
        (element) => Number(element.dataset.tabId),
      )) === ${JSON.stringify(JSON.stringify(pinnedIds))}`,
      'initial pinned renderer order',
    )
    await installProbe(hostClient)

    await runPinnedDrag(hostClient, { sourceId: pinnedIds[0], targetIndex: 3 })
    await runPinnedDrag(hostClient, { sourceId: pinnedIds[2], targetIndex: 0 })
    await runPinnedDrag(hostClient, { sourceId: pinnedIds[2], targetIndex: 0, noOp: true })
    await runPinnedDrag(hostClient, { sourceId: tabIds[4], targetIndex: 4 })

    const pinnedGroupTabIds = tabIds.slice(5, 8)
    const outsideGroupTabId = tabIds[8]
    const groupDomId = 'e2e-pinned-group'
    const groupId = await hostClient.evaluate(`(() => {
      const desiredIds = ${JSON.stringify(pinnedGroupTabIds)};
      const handles = window.webContents.getAll({ adopt: true });
      const byId = new Map(handles.map((handle) => [handle.id, handle]));
      const desired = desiredIds.map((id) => byId.get(id));
      if (desired.some((handle) => !handle)) throw new Error('Missing pinned group tab handle');
      return window.webContents.groupTabs(desired, {
        color: 'blue',
        title: 'Pinned Group',
        metadata: {
          radius: {
            group: {
              id: ${JSON.stringify(groupDomId)},
              name: 'Pinned Group',
              pinned: true,
              createdAt: Date.now(),
            },
          },
        },
      });
    })()`)
    assert.ok(Number.isInteger(groupId) && groupId > 0, 'native pinned group should be created')
    await waitFor(
      hostClient,
      `JSON.stringify(Array.from(document.querySelectorAll(
        '.tabs-sidebar__pinned-groups-section '
          + '.tabs-sidebar__group-row--tab[data-group-id="' + CSS.escape(${JSON.stringify(groupDomId)}) + '"]',
      )).filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      }).map((element) => element.textContent.replace(/\\s+/g, ' ').trim())) === ${JSON.stringify(JSON.stringify(labels.slice(5, 8)))}`,
      'initial pinned group renderer order',
    )
    await waitForStablePinnedGroupGeometry(hostClient, groupDomId)
    await runNormalIntoPinnedGroupBottom(hostClient, {
      groupDomId,
      groupId,
      initialGroupLabels: labels.slice(5, 8),
      initialGroupOrder: pinnedGroupTabIds,
      sourceLabel: labels[8],
      sourceId: outsideGroupTabId,
    })
    await runRapidGroupReorderAndExit(hostClient, {
      groupDomId,
      groupId,
      groupTabIds: [...pinnedGroupTabIds, outsideGroupTabId],
      normalTargetId: tabIds[9],
    })
  } catch (error) {
    if (hostClient) {
      artifactPath = join(userDataDir, 'pinned-reorder-regression.json')
      const probe = await hostClient.evaluate('window.__pinnedReorderProbe?.stop?.() ?? null').catch(() => null)
      const screenshot = await hostClient.send('Page.captureScreenshot', { format: 'png' }).catch(() => null)
      await writeFile(artifactPath, JSON.stringify({
        error: String(error?.stack || error),
        probe,
        appOutput: app.output(),
      }, null, 2))
      if (screenshot?.data) {
        await writeFile(join(userDataDir, 'pinned-reorder-regression.png'), Buffer.from(screenshot.data, 'base64'))
      }
    }
    error.message += artifactPath ? `\nArtifacts: ${artifactPath}` : `\nApp output: ${JSON.stringify(app.output())}`
    throw error
  } finally {
    const capturePostRollMs = Number(process.env.PINNED_REORDER_CAPTURE_POSTROLL_MS || 0)
    if (Number.isFinite(capturePostRollMs) && capturePostRollMs > 0) {
      await sleep(capturePostRollMs)
    }
    hostClient?.close()
    await stopRadius(app)
    if (!artifactPath) await rm(userDataDir, { recursive: true, force: true })
  }
})
