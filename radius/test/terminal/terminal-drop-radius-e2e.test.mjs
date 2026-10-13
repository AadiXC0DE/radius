/* global process, Buffer, URL, WebAssembly, console */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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
        rejectSend(new Error(`CDP command timed out: ${method} ${String(params.expression ?? '').slice(0, 180)}`))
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

async function seedAuthenticatedRadiusProfile(userDataDir, electronPath) {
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
  if (process.env.RADIUS_TERMINAL_TEST_PACKAGED_APP) {
    const env = { ...process.env, RADIUS_GHOSTTY_TEST_PROFILE:userDataDir, HOME:userDataDir, ELECTRON_OS_CRYPT_APP_NAME:'Radius Dev' }
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(electronPath, [join(__dirname, 'fixtures/seed-packaged-ghostty-profile.cjs'), '--use-mock-keychain'], {
      env, encoding:'utf8', timeout:15_000,
    })
    assert.equal(result.status, 0, `Unable to encrypt the packaged test session: ${result.stderr}`)
  }
}

function launchRadius({ electronPath, userDataDir, cdpPort, vitePort }) {
  const displayX = Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X)
  const displayY = Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y)
  assert(process.env.CODEX_VIRTUAL_DISPLAY_ID && Number.isFinite(displayX) && Number.isFinite(displayY),
    'Run this visible Radius test through macos-virtual-display-lab')
  const env = {
    ...process.env,
    BROWSER_SHELL_USER_DATA_DIR: userDataDir,
    BROWSER_SHELL_INITIAL_WINDOW_BOUNDS: `${displayX + 40},${displayY + 40},1280,840`,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1',
    HOME: userDataDir,
    SHELL: '/bin/bash',
    BSHELL_TEST_BRIDGE: '1',
    RADIUS_ELECTRON_EXEC_PATH: electronPath,
    ELECTRON_EXEC_PATH: electronPath,
    NODE_PATH: join(radiusRoot, 'node_modules'),
    REMOTE_DEBUGGING_PORT: String(cdpPort),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_CLI_ARGS: JSON.stringify([
      `--remote-debugging-port=${cdpPort}`,
      '--disable-features=CalculateNativeWinOcclusion',
      '--use-mock-keychain',
    ]),
    ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true,"supportFetchAPI":true,"corsEnabled":true}}]',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Dev',
    VITE_DEV_PORT: String(vitePort),
    VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW: '1',
    VITE_INSPECTOR_CHAT_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_WORKOS_CLIENT_ID: process.env.MAIN_VITE_WORKOS_CLIENT_ID || 'client_test_radius_terminal_drop',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'http://localhost:3090',
    MAIN_VITE_TCC_API_KEY: 'offline-libghostty-verification',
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

  const packaged = process.env.RADIUS_TERMINAL_TEST_PACKAGED_APP
  // Preparation is explicit; launching the Vite CLI directly gives this fixture
  // ownership of one process group (the pnpm dev wrapper intentionally detaches).
  const child = spawn(packaged || join(radiusRoot, 'node_modules/.bin/electron-vite'), packaged
    ? JSON.parse(env.ELECTRON_CLI_ARGS) : ['dev', '--', ...JSON.parse(env.ELECTRON_CLI_ARGS)], {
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
  const url = await hostClient.evaluate(`window.__browserShellBenchmark.snapshot().find(tab => tab.tabId === ${Number(tabId)})?.url`)
  assert.equal(typeof url, 'string')
  const results = await hostClient.evaluate(
    `window.__browserShellBenchmark.collectPageDiagnostics(${JSON.stringify({
      script: `location.href === ${JSON.stringify(url)} ? (${script}) : null`,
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

async function pasteIntoGhostty(hostClient, tabId, text) {
  return collectGuestDiagnostics(hostClient, tabId, `(() => {
    const input = document.querySelector('.ghostty-terminal-input');
    if (!input) throw new Error('Ghostty input missing');
    input.focus();
    const clipboard = new DataTransfer(); clipboard.setData('text/plain', ${JSON.stringify(text)});
    input.dispatchEvent(new ClipboardEvent('paste', {bubbles:true, cancelable:true, clipboardData:clipboard}));
    return true;
  })()`)
}

async function waitForHost(hostClient, expression, predicate, label) {
  let result
  for (let attempt = 0; attempt < 100; attempt++) {
    result = await hostClient.evaluate(expression, { awaitPromise: true })
    if (predicate(result)) return result
    await sleep(100)
  }
  throw new Error(`${label}: ${JSON.stringify(result)}`)
}

async function verifyPackagedGhostty(executable) {
  if (!executable) return null
  const resources = join(dirname(dirname(executable)), 'Resources')
  const archive = await open(join(resources, 'app.asar'), 'r')
  try {
    const size = Buffer.alloc(8)
    await archive.read(size, 0, 8, 0)
    const header = Buffer.alloc(size.readUInt32LE(4))
    await archive.read(header, 0, header.length, 8)
    const offset = header.length - header.readUInt32LE(0)
    const tree = JSON.parse(header.subarray(offset + 4, offset + 4 + header.readInt32LE(offset)).toString())
    assert.equal(tree.files.node_modules?.files?.['@xterm'], undefined, 'retired xterm packages must not ship')
  } finally { await archive.close() }
  const receipt = JSON.parse(await readFile(join(repoRoot, 'packages/ghostty-terminal/assets/ghostty-vt.build.json'), 'utf8'))
  const assets = []
  for (const page of ['chat', 'newtab', 'terminal']) {
    const directory = join(resources, 'app.asar.unpacked/out/radius-webui-resources/pages', page, 'assets')
    const names = (await readdir(directory)).filter(name => /^ghostty-vt-.*\.wasm$/.test(name))
    assert.equal(names.length, 1, `packaged ${page} Ghostty asset`)
    const bytes = await readFile(join(directory, names[0]))
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    assert.equal(sha256, receipt.sha256)
    const module = new WebAssembly.Module(bytes)
    assert(WebAssembly.Module.exports(module).some(entry => entry.name === 'ghostty_terminal_write'))
    assets.push({page, bytes:bytes.length, sha256})
  }
  for (const name of ['libghostty.txt', 'ghostty-web.txt']) {
    assert((await readFile(join(resources, 'licenses', name), 'utf8')).includes('Permission is hereby granted'))
  }
  return {assets, licenses:true, noXtermPackages:true}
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
    const packagedAssets = await verifyPackagedGhostty(process.env.RADIUS_TERMINAL_TEST_PACKAGED_APP)
    const evidenceDir = await mkdtemp(join(tmpdir(), 'radius-ghostty-app-e2e-'))
    const userDataDir = join(evidenceDir, 'profile')
    await mkdir(userDataDir)
    await seedAuthenticatedRadiusProfile(userDataDir, electronPath)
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
          || (Boolean(process.env.RADIUS_TERMINAL_TEST_PACKAGED_APP) && String(target.url).includes('/out/renderer/index.html'))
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
          forceNewActive: true,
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
          hasTerminal: Boolean(document.querySelector('[data-terminal-engine="libghostty-vt"] canvas')),
          engine: document.querySelector('[data-terminal-engine]')?.dataset.terminalEngine,
        }))()`,
        (diagnostics) => diagnostics?.readyState === 'complete' && diagnostics.hasTerminal === true,
        'terminal surface readiness',
      )

      const nativePath = '/tmp/radius-terminal-drop-e2e.png'
      const dispatch = await collectGuestDiagnostics(
        hostClient,
        tabId,
        `(() => {
          const target = document.querySelector('.ghostty-terminal-canvas');
          if (!target) return { success: false, reason: 'missing-target' };
          window.__ghosttyWrites = [];
          const bridge = window.browserShell;
          window.browserShell = { ...bridge, terminal: { ...bridge.terminal, write: async request => {
            const trace = {request}; window.__ghosttyWrites.push(trace);
            try { return trace.result = await bridge.terminal.write(request); }
            catch (error) { trace.error = String(error); throw error; }
          } } };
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
            session: {...target.closest('[data-terminal-engine]').dataset},
          };
        })()`,
      )
      assert.equal(dispatch.success, true, JSON.stringify(dispatch))
      assert.equal(dispatch.events.at(-1)?.defaultPrevented, true, 'terminal should own the drop')
      assert.equal(dispatch.nativePayload, JSON.stringify([nativePath]))

      const rendered = await waitForGuest(
        hostClient,
        tabId,
        `(async () => {
          const sessions = await window.browserShell.terminal.list({scopeId:'terminal-drop-e2e'});
          const session = sessions.find(item => item.terminalInstanceId === 'terminal-drop-e2e');
          if (!session) return {text:''};
          const response = await window.browserShell.terminal.start({scopeId:session.scopeId,
            conversationId:session.conversationId, projectPath:session.projectPath,
            terminalInstanceId:session.terminalInstanceId});
          if (response.snapshot?.id !== document.querySelector('[data-terminal-engine]')?.dataset.terminalSessionId)
            throw new Error('Reattaching the session spawned a duplicate shell: ' + JSON.stringify(sessions));
          return {text: response.replayData ?? '', writes:window.__ghosttyWrites,
            session:{...document.querySelector('[data-terminal-engine]')?.dataset}};
        })()`,
        (diagnostics) => diagnostics?.text?.includes('radius-terminal-drop-e2e.png'),
        'dropped path to reach the real shell through Ghostty',
      )
      assert.match(rendered.text, /radius-terminal-drop-e2e\.png/)
      const visual = await collectGuestDiagnostics(hostClient, tabId, `(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const host = document.querySelector('[data-terminal-engine]');
        const canvas = host?.querySelector('canvas');
        return {engine:host?.dataset.terminalEngine, revision:host?.dataset.terminalEngineRevision,
          sha256:host?.dataset.terminalEngineSha256, selfTest:host?.dataset.terminalEngineSelfTest,
          noXterm:!document.querySelector('.xterm'), image:canvas?.toDataURL('image/png')};
      })()`)
      assert.equal(visual.engine, 'libghostty-vt')
      assert.equal(visual.selfTest, 'true')
      assert.equal(visual.noXterm, true)
      assert(visual.image?.startsWith('data:image/png;base64,'))
      await writeFile(join(evidenceDir, 'terminal.png'), Buffer.from(visual.image.split(',')[1], 'base64'))
      delete visual.image
      const sessionId = rendered.session.terminalSessionId
      const verifyControls = async (surfaceTabId, needle) => {
        await collectGuestDiagnostics(hostClient, surfaceTabId, `(() => {
          const host=document.querySelector('[data-terminal-engine]');
          host.querySelector('[data-action="find"]').click();
          const input=host.querySelector('input[type="search"]');
          input.value=${JSON.stringify(needle)};
          input.dispatchEvent(new Event('input',{bubbles:true}));
          return true;
        })()`)
        const found=await waitForGuest(hostClient,surfaceTabId,`(() => {
          const host=document.querySelector('[data-terminal-engine]');
          return {status:host.querySelector('[data-search-status]')?.textContent,
            focused:document.activeElement===host.querySelector('input[type="search"]')};
        })()`,result=>/^1 \/ [1-9]/.test(result?.status??''),'terminal history search')
        assert.equal(found.focused,true,'terminal focus capture must not steal the search input')
        const controls=await collectGuestDiagnostics(hostClient,surfaceTabId,`(() => {
          const host=document.querySelector('[data-terminal-engine]');
          const identity=host.dataset.terminalSessionId;
          const input=host.querySelector('input[type="search"]');
          input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
          const restoredFocus=document.activeElement===host.querySelector('.ghostty-terminal-input');
          const before=host.querySelector('[data-action="reset"]').textContent;
          host.querySelector('[data-action="larger"]').click();
          const larger=host.querySelector('[data-action="reset"]').textContent;
          host.querySelector('[data-action="smaller"]').click();
          host.querySelector('[data-action="reader"]').click();
          const reader=host.querySelector('.terminal-reader');
          const readable=!reader.hidden&&reader.textContent.length>0;
          host.querySelector('[data-action="reader"]').click();
          return {restoredFocus,zoomed:before!==larger,readable,sameSession:host.dataset.terminalSessionId===identity};
        })()`)
        for(const value of Object.values(controls))assert.equal(value,true,JSON.stringify(controls))
        return {search:found,...controls}
      }
      const popoutControls = await verifyControls(tabId,'radius-terminal-drop-e2e.png')
      const originalSessions = await hostClient.evaluate("window.browserShell.terminal.list({scopeId:'terminal-drop-e2e'})", { awaitPromise: true })
      assert.equal(originalSessions.length, 1)
      const sharedUrl = `${terminalUrl}#shared-view`
      const secondOpened = await hostClient.evaluate(`window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: sharedUrl, forceNewActive: true, backgroundUrls: [], timeoutMs: 30_000,
      })})`, { awaitPromise: true })
      const secondTabId = secondOpened.activeTabId
      await waitForGuest(hostClient, secondTabId, `({...document.querySelector('[data-terminal-engine]')?.dataset})`,
        result => result?.terminalSessionId === sessionId && result.terminalSessionState === 'running', 'second view shares the first PTY')
      const split = await hostClient.evaluate(`window.__browserShellBenchmark.splitActiveWithTabs([${tabId}])`, { awaitPromise: true })
      assert.equal(split.leaves.length, 2)
      await hostClient.evaluate(`window.browserShell.terminal.resize({terminalId:${JSON.stringify(sessionId)}, cols:61, rows:19})`, {awaitPromise:true})
      for (const id of [tabId, secondTabId]) {
        await waitForGuest(hostClient, id, `({...document.querySelector('[data-terminal-engine]')?.dataset})`,
          result => result?.terminalColumns === '61' && result.terminalRows === '19', 'shared Ghostty views follow the PTY grid')
        const surface = await collectGuestDiagnostics(hostClient, id, `(() => {
          const host = document.querySelector('[data-terminal-engine]');
          const canvas = host?.querySelector('canvas');
          return {id:host?.dataset.terminalSessionId, visible:canvas?.checkVisibility({visibilityProperty:true}), width:canvas?.width};
        })()`)
        assert.equal(surface.id, sessionId)
        assert.equal(surface.visible, true)
        assert(surface.width > 0)
      }
      await pasteIntoGhostty(hostClient, secondTabId, '\u0015printf "SHARED_%s\\n" alive\r')
      const replayExpression = `(async () => {
        const session = (await window.browserShell.terminal.list({scopeId:'terminal-drop-e2e'}))[0];
        const response = await window.browserShell.terminal.start({...session});
        return {text:response.replayData, id:response.snapshot?.id};
      })()`
      await waitForHost(hostClient, replayExpression, result => result?.text?.includes('SHARED_alive'), 'shared view input')
      await hostClient.evaluate(`window.__browserShellBenchmark.closeTabs([${tabId}])`, { awaitPromise: true })
      const survivor = await hostClient.evaluate("window.browserShell.terminal.list({scopeId:'terminal-drop-e2e'})", { awaitPromise: true })
      assert.equal(survivor.length, 1)
      assert.equal(survivor[0].pid, originalSessions[0].pid)
      assert.equal(survivor[0].state, 'running')
      await pasteIntoGhostty(hostClient, secondTabId, 'printf "AFTER_CLOSE_%s\\n" alive\r')
      await waitForHost(hostClient, replayExpression, result => result?.text?.includes('AFTER_CLOSE_alive'), 'surviving view remains interactive')
      await hostClient.evaluate(`window.__browserShellBenchmark.closeTabs([${secondTabId}])`, { awaitPromise: true })
      await waitForHost(hostClient, "window.browserShell.terminal.list({scopeId:'terminal-drop-e2e'})",
        result => result.length === 1 && result[0].state === 'exited', 'final browser view releases the PTY')
      const dockOpened = await hostClient.evaluate(`window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: 'radius://newtab/', forceNewActive: true, backgroundUrls: [], timeoutMs: 10_000,
      })})`, { awaitPromise: true })
      const dockTabId = dockOpened.activeTabId
      const toggleDock = () => hostClient.evaluate(`window.dispatchEvent(new CustomEvent('browser-shell:newtab-terminal-toggle', {
        detail:{browserTabId:${dockTabId}, focusIfOpen:false}
      }))`)
      await toggleDock()
      const dock = await waitForGuest(hostClient, dockTabId, `({...document.querySelector('[data-terminal-engine]')?.dataset,
        href:location.href, text:document.body.innerText.slice(0,500), state:document.readyState})`,
        result => result?.terminalSessionState === 'running', 'project terminal dock')
      const dockId = dock.terminalSessionId
      await pasteIntoGhostty(hostClient, dockTabId, 'printf "DOCK_%s\\n" ready\r')
      await collectGuestDiagnostics(hostClient, dockTabId, `(() => {
        window.__retainedGhosttyHost = document.querySelector('[data-terminal-engine]');
        document.querySelector('button[aria-label="Minimize terminal"]').click(); return true;
      })()`)
      await waitForGuest(hostClient, dockTabId, `!document.querySelector('[data-terminal-engine]')`, Boolean, 'dock hides')
      await hostClient.evaluate(`window.browserShell.terminal.write({terminalId:${JSON.stringify(dockId)}, data:'printf "HIDDEN_%s\\\\n" output\\r'})`, { awaitPromise: true })
      await toggleDock()
      await waitForGuest(hostClient, dockTabId, `(() => {
        const host = document.querySelector('[data-terminal-engine]');
        return {same:host === window.__retainedGhosttyHost, id:host?.dataset.terminalSessionId};
      })()`, result => result?.same && result.id === dockId, 'dock restores the retained Ghostty view')
      const dockSessions = await hostClient.evaluate('window.browserShell.terminal.list()', { awaitPromise: true })
      const dockSnapshot = dockSessions.find(session => session.id === dockId)
      const dockReplay = await hostClient.evaluate(`window.browserShell.terminal.start(${JSON.stringify(dockSnapshot)})`, { awaitPromise: true })
      assert.equal(dockReplay.snapshot.id, dockId)
      assert.match(dockReplay.replayData, /HIDDEN_output/)
      const dockControls = await verifyControls(dockTabId,'HIDDEN_output')
      const dockPopoutUrl = new URL('radius://terminal/')
      for (const key of ['scopeId', 'conversationId', 'projectPath', 'terminalInstanceId']) {
        dockPopoutUrl.searchParams.set(key, dockSnapshot[key])
      }
      const popout = await hostClient.evaluate(`window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl:dockPopoutUrl.toString(), forceNewActive:true, backgroundUrls:[], timeoutMs:10_000,
      })})`, {awaitPromise:true})
      await waitForGuest(hostClient, popout.activeTabId, `({...document.querySelector('[data-terminal-engine]')?.dataset})`,
        result => result?.terminalSessionId === dockId, 'dock popout shares the existing shell')
      const dockSplit = await hostClient.evaluate(`window.__browserShellBenchmark.splitActiveWithTabs([${dockTabId}])`, {awaitPromise:true})
      assert.equal(dockSplit.leaves.length, 2)
      await pasteIntoGhostty(hostClient, popout.activeTabId, 'printf "DOCK_POPOUT_%s\\n" shared\r')
      await waitForHost(hostClient, `window.browserShell.terminal.start(${JSON.stringify(dockSnapshot)})`,
        result => result?.replayData?.includes('DOCK_POPOUT_shared'), 'interactive shared dock/popout')
      await hostClient.evaluate(`window.__browserShellBenchmark.closeTabs([${popout.activeTabId}])`, {awaitPromise:true})
      const afterPopout = await hostClient.evaluate('window.browserShell.terminal.list()', {awaitPromise:true})
      assert.equal(afterPopout.find(session => session.id === dockId)?.state, 'running')
      const other = await hostClient.evaluate(`window.__browserShellBenchmark.openTabSet(${JSON.stringify({
        activeUrl: 'about:blank', forceNewActive: true, backgroundUrls: [], timeoutMs: 10_000,
      })})`, { awaitPromise: true })
      await hostClient.evaluate(`window.__browserShellBenchmark.focusTab(${dockTabId})`, { awaitPromise: true })
      assert.equal(await collectGuestDiagnostics(hostClient, dockTabId,
        "document.querySelector('[data-terminal-engine]') === window.__retainedGhosttyHost"), true)
      await hostClient.evaluate(`window.__browserShellBenchmark.closeTabs([${dockTabId},${other.activeTabId}])`, { awaitPromise: true })
      await waitForHost(hostClient, 'window.browserShell.terminal.list()',
        result => result.find(session => session.id === dockId)?.state === 'exited', 'closing the dock browser tab cleans up its PTY')
      const bounds = await hostClient.evaluate('({x:screenX,y:screenY,width:outerWidth,height:outerHeight})')
      const display = { x: Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X), y: Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y),
        width: Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH), height: Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_HEIGHT) }
      assert(bounds.x >= display.x && bounds.y >= display.y
        && bounds.x + bounds.width <= display.x + display.width && bounds.y + bounds.height <= display.y + display.height,
      JSON.stringify({ bounds, display }))
      await writeFile(join(evidenceDir, 'result.json'), JSON.stringify({ passed: true, mode: process.env.RADIUS_TERMINAL_TEST_PACKAGED_APP ? 'packaged' : 'development',
        ...visual, bounds, display, drop: dispatch, shared: {pid:originalSessions[0].pid, simultaneousViews:2, finalState:'exited'},
        dock: {retainedAcrossHide:true, hiddenOutput:true, retainedAcrossTabSwitch:true, sharedPopout:true, finalState:'exited'},
        packagedAssets, controls:{popout:popoutControls,dock:dockControls},
        displayMetadata: process.env.CODEX_VIRTUAL_DISPLAY_METADATA }, null, 2))
      console.log(`Ghostty application evidence: ${evidenceDir}`)
    } catch (error) {
      await writeFile(join(evidenceDir, 'failure.txt'), String(error?.stack ?? error))
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nEvidence: ${evidenceDir}`, { cause: error })
    } finally {
      hostClient?.close()
      await stopRadius(app)
      await writeFile(join(evidenceDir, 'app.log'), JSON.stringify(app.output(), null, 2))
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
}
