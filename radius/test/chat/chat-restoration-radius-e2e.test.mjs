import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import process from 'node:process'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'
import WebSocket from 'ws'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)
const firstAnswer = 'Recovered first answer: the saved reply is intact.'
const finalAnswer = 'Final answer after all four follow-ups.'
const followUps = ['Follow-up one', 'Follow-up two', 'Follow-up three', 'Follow-up four']
const chatId = 'chat-restore-regression'
const chatUrl = `radius://chat/?id=${chatId}`

async function freePort() {
  const server = createServer()
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  await new Promise(done => server.close(done))
  return port
}

async function connect(url) {
  const socket = new WebSocket(url)
  await new Promise((done, reject) => { socket.once('open', done); socket.once('error', reject) })
  let nextId = 0
  const pending = new Map()
  socket.on('message', data => {
    const response = JSON.parse(String(data))
    const request = pending.get(response.id)
    if (!request) return
    pending.delete(response.id)
    clearTimeout(request.timer)
    if (response.error) request.reject(new Error(response.error.message))
    else request.resolve(response.result)
  })
  socket.on('close', () => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Target closed')) }
    pending.clear()
  })
  const call = (method, params = {}) => new Promise((resolveResult, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)) }, 20_000)
    pending.set(id, { resolve: resolveResult, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return { call, close: () => socket.close(), async evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  } }
}

test('built Radius restores an orphaned chat, reloads it, reopens History and survives a process restart', {
  skip: process.env.RADIUS_CHAT_RESTORE_E2E !== '1', timeout: 240_000,
}, async () => {
  const outputRoot = process.env.RADIUS_CHAT_RESTORE_OUTPUT || tmpdir()
  await mkdir(outputRoot, { recursive: true })
  const dir = await mkdtemp(join(outputRoot, 'radius-chat-restore-'))
  const home = join(dir, 'radius-home'), userData = join(dir, 'user-data')
  await mkdir(join(home, 'state'), { recursive: true })
  await mkdir(join(userData, 'agent-runtimes'), { recursive: true })
  await writeFile(join(home, 'config.toml'), '[preferences]\nwarn_before_quitting = false\n')
  await writeFile(join(userData, 'agent-runtimes', '.radius-provisioning.json'), JSON.stringify({
    schemaVersion: 1, agents: { codex: { retention: 'evicted' }, 'claude-code': { retention: 'evicted' } },
  }))
  const seed = spawn(process.execPath, ['--import', 'tsx', '--', join(root, 'test/chat/fixtures/restored-chat-seed.ts'), home],
    { cwd: root, env: { ...process.env, TSX_TSCONFIG_PATH: join(root, 'tsconfig.test.json') }, stdio: 'pipe' })
  let seedLog = ''
  seed.stderr.on('data', data => { seedLog += data })
  assert.equal(await new Promise((done, reject) => { seed.once('exit', done); seed.once('error', reject) }), 0, seedLog)
  const electron = process.env.RADIUS_ELECTRON_EXEC_PATH || require('electron')
  const port = await freePort(), mainPort = await freePort()
  const env = { ...process.env, RADIUS_HOME: home, BROWSER_SHELL_USER_DATA_DIR: userData,
    BROWSER_SHELL_SKIP_STARTUP_NUX: '1', BSHELL_TEST_BRIDGE: '1', RADIUS_AUTH_BYPASS: '1',
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1', BROWSER_SHELL_KEEP_WINDOWS_HIDDEN: '0',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius Chat Restore Test',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]),
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  let child, host, main, page, log = ''
  const stages = []
  async function wait(check, label) {
    const until = Date.now() + 45_000
    let lastError
    while (Date.now() < until) {
      if (child?.exitCode !== null) throw new Error(`Radius exited before ${label}: ${log.slice(-6000)}`)
      try { const value = await check(); if (value) return value } catch (error) { lastError = error }
      await delay(100)
    }
    throw new Error(`Timed out: ${label}; ${lastError?.message || ''}; ${log.slice(-3000)}`)
  }
  async function targets() { return await (await globalThis.fetch(`http://127.0.0.1:${port}/json/list`)).json() }
  async function launch() {
    child = spawn(electron, [root, `--remote-debugging-port=${port}`, `--inspect=${mainPort}`,
      '--use-mock-keychain', '--disable-background-networking'], { cwd: root, env, stdio: 'pipe' })
    child.stdout.on('data', data => { log += data })
    child.stderr.on('data', data => { log += data })
    child.on('error', error => { log += String(error) })
    const target = await wait(async () => (await targets()).find(target => target.type === 'page' && target.url.endsWith('/out/renderer/index.html')), 'host target')
    host = await connect(target.webSocketDebuggerUrl)
    await wait(() => host.evaluate('Boolean(window.__browserShellBenchmark && window.webContents)'), 'native host ready')
    const mainTarget = await wait(async () => (await (await globalThis.fetch(`http://127.0.0.1:${mainPort}/json/list`)).json())[0], 'main inspector')
    main = await connect(mainTarget.webSocketDebuggerUrl)
  }
  async function verify(label) {
    page?.close()
    const target = await wait(async () => (await targets()).find(target => target.url.startsWith('radius://chat/') && target.url.includes(chatId)), `${label} chat page`)
    page = await connect(target.webSocketDebuggerUrl)
    const text = await wait(async () => {
      const text = await page.evaluate('document.body.innerText')
      return text.includes(firstAnswer) && text.includes(finalAnswer) && followUps.every(value => text.includes(value)) && text
    }, `${label} answers and follow-ups`)
    assert.ok(!text.includes('Chat not found'))
    const ordered = [firstAnswer, ...followUps, finalAnswer].map(value => text.indexOf(value))
    assert.deepEqual([...ordered].sort((a, b) => a - b), ordered, `${label}: follow-ups must precede the final answer`)
    for (const value of [firstAnswer, finalAnswer, ...followUps]) assert.equal(text.split(value).length - 1, 1, `${label}: duplicate ${value}`)
    const screenshot = await page.call('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(dir, `${label}.png`), Buffer.from(screenshot.data, 'base64'))
    await writeFile(join(dir, `${label}.txt`), text)
    stages.push(label)
    console.log(JSON.stringify({ stage: label, passed: true }))
  }
  async function quit() {
    page?.close(); host?.close()
    await main.evaluate("(() => { const {app} = process.getBuiltinModule('module').createRequire(process.execPath)('electron'); setTimeout(() => app.quit(), 100); return true })()")
    main.close()
    await new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error('Graceful quit timed out')), 20_000)
      if (child.exitCode !== null) { clearTimeout(timer); done(); return }
      child.once('exit', () => { clearTimeout(timer); done() })
    })
  }
  try {
    await launch()
    const original = await host.evaluate(`window.browserShell.lookupChatConversation({conversationId:${JSON.stringify(chatId)}})`)
    assert.equal(original.scopeId, 'no-project:default:99')
    await host.evaluate(`window.__browserShellBenchmark.openTabSet({activeUrl:${JSON.stringify(chatUrl)},forceNewActive:true})`)
    await verify('cold-open')
    await page.call('Page.reload')
    await verify('same-url-reload')
    await host.evaluate('window.__browserShellBenchmark.openTabSet({activeUrl:"about:blank"})')
    await main.evaluate(`(() => { const {BrowserWindow} = process.getBuiltinModule('module').createRequire(process.execPath)('electron');
      // Not getAllWindows()[0]: that can be the Space presentation host, which loads no renderer.
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/out/renderer/index.html'));
      if (!window) throw new Error('No Radius renderer window');
      window.webContents.send('browser-shell:chat-conversation:open-from-history', ${JSON.stringify(original)}); return true;
    })()`)
    await verify('history-reopen')
    await host.evaluate("localStorage.removeItem('browser-shell.chat.host.v2')")
    await quit()
    await launch()
    await verify('process-restart')
    await quit()
    await writeFile(join(dir, 'result.json'), JSON.stringify({ passed: true, stages, electron, root,
      platform: process.platform, arch: process.arch, node: process.version, originalScope: original.scopeId }, null, 2))
  } catch (error) {
    await writeFile(join(dir, 'result.json'), JSON.stringify({ passed: false, stages, error: String(error.stack || error) }, null, 2))
    throw error
  } finally {
    page?.close(); host?.close(); main?.close()
    // The fixture owns this process and its disposable profile. A failed quit
    // must not leave a modal dialog or child process hanging the test runner.
    if (child && child.exitCode === null) child.kill('SIGKILL')
    await writeFile(join(dir, 'electron.log'), log)
    console.log(`Chat restore runtime evidence: ${dir}`)
  }
})
