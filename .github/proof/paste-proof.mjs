// Launches the built Radius app on macOS, pastes a URL into the chat composer,
// clicks the link, presses "Open link", and saves screenshots of every step.
// Launch flags mirror radius/test/chat-streaming/worked-disclosure-layout-radius-e2e.test.mjs.
/* global process, document, window, Buffer */
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '../../radius')
const require = createRequire(join(root, 'package.json'))
const WebSocket = require('ws')
const outDir = resolve(process.env.PROOF_OUT || 'proof-out')
const PASTED = process.env.PROOF_URL || 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
const result = { variant: process.env.PROOF_VARIANT, pasted: PASTED, steps: [] }
const note = (step, data = {}) => { result.steps.push({ step, ...data }); console.log(`[proof] ${step}`, JSON.stringify(data)) }

async function freePort() {
  const server = createServer()
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  await new Promise(done => server.close(done))
  return port
}

class Cdp {
  static async open(url) {
    const socket = new WebSocket(url)
    await new Promise((done, reject) => { socket.once('open', done); socket.once('error', reject) })
    return new Cdp(socket)
  }
  constructor(socket) {
    this.socket = socket; this.id = 0; this.pending = new Map()
    socket.on('message', data => {
      const m = JSON.parse(String(data))
      if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id) }
    })
  }
  async send(method, params = {}) {
    const id = ++this.id
    const m = await new Promise(done => { this.pending.set(id, done); this.socket.send(JSON.stringify({ id, method, params })) })
    if (m.error) throw new Error(`${method}: ${m.error.message}`)
    return m.result
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 1500))
    return r.result.value
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(outDir, name), Buffer.from(data, 'base64'))
    note(`screenshot ${name}`)
  }
  async click(x, y) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 })
    }
  }
  close() { this.socket.close() }
}

async function main() {
  await mkdir(outDir, { recursive: true })
  const dir = await mkdtemp(join(tmpdir(), 'radius-paste-proof-'))
  const home = join(dir, 'radius-home'), userData = join(dir, 'user-data')
  await mkdir(home, { recursive: true })
  await mkdir(join(userData, 'agent-runtimes'), { recursive: true })
  await writeFile(join(home, 'config.toml'), '[preferences]\nwarn_before_quitting = false\n')
  await writeFile(join(userData, 'agent-runtimes', '.radius-provisioning.json'), JSON.stringify({
    schemaVersion: 1, agents: { codex: { retention: 'evicted' }, 'claude-code': { retention: 'evicted' } },
  }))

  const electron = process.env.RADIUS_ELECTRON_EXEC_PATH || require('electron')
  const port = await freePort()
  const env = { ...process.env, RADIUS_HOME: home, BROWSER_SHELL_USER_DATA_DIR: userData,
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1', BSHELL_TEST_BRIDGE: '1', RADIUS_AUTH_BYPASS: '1',
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1', BROWSER_SHELL_KEEP_WINDOWS_HIDDEN: '0',
    BROWSER_SHELL_SKIP_QUIT_CONFIRMATION: '1',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Paste Proof',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]),
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  const child = spawn(electron, [root, `--remote-debugging-port=${port}`, '--use-mock-keychain',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling'], { cwd: root, env, stdio: 'pipe' })
  let log = ''
  child.stdout.on('data', d => { log += d })
  child.stderr.on('data', d => { log += d })

  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const wait = async (check, label, ms = 120_000) => {
    const until = Date.now() + ms
    let last
    while (Date.now() < until) {
      if (child.exitCode !== null) throw new Error(`Radius exited before ${label}`)
      try { const v = await check(); if (v) return v } catch (e) { last = e }
      await delay(300)
    }
    throw new Error(`Timed out: ${label}; ${last?.message || ''}`)
  }

  try {
    const host = await wait(async () => (await targets()).find(t => t.type === 'page'
      && t.url.endsWith('/out/renderer/index.html')), 'host target')
    const hostCdp = await Cdp.open(host.webSocketDebuggerUrl)
    await wait(() => hostCdp.eval('Boolean(window.__browserShellBenchmark && window.webContents)'), 'native host ready')
    note('app launched')
    await hostCdp.eval('window.__browserShellBenchmark.openTabSet({activeUrl:"radius://chat/",forceNewActive:true})')

    const chat = await wait(async () => (await targets()).find(t => t.url.startsWith('radius://chat/')), 'chat page')
    note('chat page open', { url: chat.url })
    const page = await Cdp.open(chat.webSocketDebuggerUrl)
    await page.send('Page.enable')
    const composerExpr = "Array.from(document.querySelectorAll('.ProseMirror')).find(p => p.contentEditable === 'true')"
    await wait(() => page.eval(`Boolean(${composerExpr})`), 'composer')
    await delay(1500)
    await page.shot('0-empty-composer.png')

    // A paste event with real clipboard data, handled by the composer's own handlePaste.
    await page.eval(`(() => {
      const composer = ${composerExpr}
      composer.focus()
      const data = new DataTransfer()
      data.setData('text/plain', ${JSON.stringify(PASTED)})
      composer.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })()`)
    await delay(800)
    const pasted = await page.eval(`(() => {
      const composer = ${composerExpr}
      const a = composer.querySelector('a[data-chat-composer-link]')
      return { composerText: composer.innerText, linkText: a?.textContent ?? null, linkHref: a?.getAttribute('href') ?? null }
    })()`)
    note('pasted', pasted)
    await page.shot('1-pasted.png')

    // Real (trusted) mouse click on the link opens the composer link menu.
    const linkRect = await page.eval(`(() => { const r = (${composerExpr}).querySelector('a[data-chat-composer-link]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    await page.click(linkRect.x, linkRect.y)
    await delay(800)
    await page.shot('2-link-menu.png')

    const before = new Set((await targets()).map(t => t.id))
    const openRect = await wait(() => page.eval(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === 'Open link')
      if (!b) return null
      const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })()`), '"Open link" button', 10_000)
    await page.click(openRect.x, openRect.y)
    note('clicked Open link')

    const opened = await wait(async () => (await targets()).find(t => t.type === 'page' && !before.has(t.id)
      && /wikipedia\.org/.test(t.url)), 'opened tab', 30_000).catch(() => null)
    if (opened) {
      const tab = await Cdp.open(opened.webSocketDebuggerUrl)
      await tab.send('Page.enable')
      await wait(() => tab.eval("document.readyState === 'complete'"), 'opened page load', 30_000).catch(() => {})
      await delay(1500)
      const info = await tab.eval('({ url: location.href, title: document.title, noArticle: document.body.innerText.includes("does not have an article with this exact name") })')
      note('opened page', info)
      await tab.shot('3-opened-page.png')
      tab.close()
    } else {
      note('opened page', { found: false, targets: (await targets()).map(t => t.url) })
    }
    await hostCdp.shot('4-window.png').catch(() => {})
    result.ok = true
  } catch (error) {
    result.ok = false
    result.error = String(error?.stack || error)
    console.error(error)
    try { for (const t of await targets()) note('target', { type: t.type, url: t.url }) } catch {}
  } finally {
    await writeFile(join(outDir, 'result.json'), JSON.stringify(result, null, 2))
    await writeFile(join(outDir, 'app.log'), log.slice(-200_000))
    child.kill('SIGTERM')
    await delay(2000)
    if (child.exitCode === null) child.kill('SIGKILL')
  }
  process.exit(result.ok ? 0 : 1)
}

main()
