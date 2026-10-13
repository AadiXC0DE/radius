/* global require, process, Response, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron fixture. */
const { app, BrowserWindow, protocol, session } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join, basename, dirname } = require('node:path')
const { URL, URLSearchParams } = require('node:url')
const runDir = process.env.RADIUS_PAGE_CONTEXT_SEND_RUN
const buildDir = process.env.RADIUS_CHAT_BUILD
const { pageReferencesFromTabAttachments } = require(join(dirname(runDir), 'references.cjs'))
mkdirSync(runDir, { recursive: true })
app.setPath('userData', join(runDir, 'profile'))
app.on('window-all-closed', () => {})
const report = { cases: [], errors: [], console: [], hiddenWindowsOnly: true, actualAgentSends: 0 }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check, label) {
  for (let i = 0; i < 500; i++) { if (await check()) return; await pause(10) }
  throw new Error(`Timed out: ${label}`)
}
const html = readFileSync(join(buildDir, 'index.html'), 'utf8')
const seed = { chatId: 'page-context-send', page: { kind: 'browser-tab', path: 'browser-tab',
  id: 'tab:7', tabId: 'tab:7', url: 'https://example.test/article', label: 'Source page context' } }
const snapshot = { route: { chatId: seed.chatId, exists: true, label: 'New Chat' },
  runtime: { provider: 'pi', model: 'openai/gpt-5', intelligenceLevel: 'medium', speed: 'standard', permissionMode: 'default' },
  composer: { draft: '', queuedMessages: [] }, session: { isStreaming: false, messages: [], messageCount: 0 } }
let hostSnapshot = snapshot
const bridge = `<script>(() => {
  const listeners = new Map(); window.__commands = [];
  window.__snapshot = __RADIUS_FIXTURE_SNAPSHOT__;
  window.__emit = (channel, payload) => { for (const fn of listeners.get(channel) || []) fn(payload) };
  window.__publish = next => { window.__snapshot = next; window.__emit('chat:snapshot', next) };
  window.contentViewPage = { info: null,
    onMessage: (channel, fn) => { if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn); return () => listeners.get(channel).delete(fn) },
    postMessage: (channel, payload) => {
      window.__commands.push({ channel, payload });
      if (channel === 'chat:command' && payload.type === 'ready') {
        setTimeout(() => window.__emit('chat:snapshot', window.__snapshot), 0);
      }
      if (channel === 'radius-api:ready-request') {
        setTimeout(() => window.__emit('radius-api:ready', { ready: true }), 0);
      }
      if (channel === 'radius-api:request') {
        const result = payload.path === 'agent.resumeAdvice' ? { warn: false } : null;
        setTimeout(() => window.__emit('radius-api:response', {
          requestId: payload.requestId, success: true, result
        }), 0);
      }
    }
  };
})()</script>`
const readCards = `(() => ({
  composer: [...document.querySelectorAll('[data-chat-input-shell] [data-attachment-card-title]')].map(e=>e.textContent),
  sent: [...document.querySelectorAll('[class~="group/user-message"] [data-attachment-card-title]')].map(e=>e.textContent),
  text: [...document.querySelectorAll('.user-message-editor')].map(e=>e.textContent),
  commands: window.__commands.filter(e=>['send','queue','steer'].includes(e.payload?.type))
}))()`
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }))
  protocol.handle('radius', request => {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/assets/')) {
      const file = basename(url.pathname)
      const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'image/svg+xml'
      return new Response(readFileSync(join(buildDir, 'assets', file)), { headers: { 'Content-Type': type } })
    }
    return new Response(html.replace('<head>', '<head>' + bridge.replace('__RADIUS_FIXTURE_SNAPSHOT__', JSON.stringify(hostSnapshot))),
      { headers: { 'Content-Type': 'text/html' } })
  })
  const window = new BrowserWindow({ show: false, width: 600, height: 760,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true } })
  const js = code => window.webContents.executeJavaScript(code)
  window.webContents.on('console-message', event => {
    report.console.push(event.message)
    if (event.level === 'error') report.errors.push(event.message)
  })
  try {
    const fragment = new URLSearchParams({ radiusPageContext: JSON.stringify(seed) })
    await window.loadURL(`radius://chat/?id=${seed.chatId}#${fragment}`)
    await waitFor(() => js('Boolean(document.querySelector("#app .ProseMirror")) && !document.getElementById("radius-chat-boot-shell")'), 'chat hydration')
    await waitFor(async () => (await js(readCards)).composer.includes(seed.page.label), 'composer context')
    report.initial = await js(readCards)
    const enter = async text => {
      await js(`(() => { const editor=document.querySelector('[data-chat-input-shell] .ProseMirror');
        editor.focus(); document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`)
      await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="Send message"]:not(:disabled)'))`), 'send enabled')
      await js(`document.querySelector('button[aria-label="Send message"]').click()`)
    }
    await enter('How did I do?')
    await waitFor(async () => (await js(readCards)).commands.length === 1, 'send command')
    await waitFor(async () => (await js(readCards)).sent.includes(seed.page.label), 'optimistic context card')
    const optimistic = await js(readCards)
    assert.deepEqual(optimistic.composer, [])
    assert.deepEqual(optimistic.sent, [seed.page.label])
    const command = optimistic.commands[0].payload
    assert.equal(command.type, 'send')
    assert.equal(command.mentionContexts[0].tabId, 'tab:7')
    assert.equal(command.tabAttachments[0].url, seed.page.url)
    const message = { id: 'confirmed-1', role: 'user', parts: [{ type: 'text', text: command.text }], metadata: {
      clientMessageId: command.clientMessageId, htmlContent: command.htmlContent,
      pageReferences: pageReferencesFromTabAttachments(command.tabAttachments) } }
    const confirmedSnapshot = { ...snapshot, session: { isStreaming: false, messages: [message], messageCount: 1 } }
    hostSnapshot = confirmedSnapshot
    await js(`window.__publish(${JSON.stringify(confirmedSnapshot)})`)
    await pause(150)
    const confirmed = await js(readCards)
    assert.deepEqual(confirmed.composer, [])
    assert.deepEqual(confirmed.sent, [seed.page.label], 'Confirmation must replace, not duplicate or drop, the card')
    writeFileSync(join(runDir, 'sent-card.png'), (await window.webContents.capturePage()).toPNG())
    await enter('Follow-up without attaching the page again')
    await waitFor(async () => (await js(readCards)).commands.length === 2, 'second send')
    const next = (await js(readCards)).commands[1].payload
    assert.equal(next.tabAttachments?.length ?? 0, 0)
    assert.equal(next.mentionContexts?.length ?? 0, 0)
    report.cases.push({ name: 'send-to-optimistic-to-confirmed', optimistic, confirmed, next })
    // History/state persistence must not revive the consumed composer seed.
    const reloaded = new Promise(resolve => window.webContents.once('did-finish-load', resolve))
    window.reload()
    await reloaded
    await waitFor(() => js('Boolean(document.querySelector("#app .ProseMirror")) && !document.getElementById("radius-chat-boot-shell")'), 'reload hydration')
    await waitFor(async () => (await js(readCards)).sent.includes(seed.page.label), 'reloaded transcript context')
    assert.deepEqual((await js(readCards)).composer, [])
    assert.equal(window.isVisible(), false)
    report.cases.push({ name: 'reload-does-not-restore-consumed-card', cards: await js(readCards) })
  } catch (error) {
    report.bridge = await js(`({ commands: window.__commands, bridgeKeys: Object.keys(window.contentViewPage ?? {}), snapshot: window.__snapshot })`).catch(() => null)
    report.dom = await js('document.body.innerHTML.slice(-16000)').catch(() => '')
    report.cards = await js(readCards).catch(() => null)
    throw error
  } finally { window.destroy() }
  report.passed = true
  finish(0)
}).catch(error => { report.error = error.stack; finish(1) })
const timer = setTimeout(() => { report.error = 'timeout'; finish(1) }, 45000)
function finish(code) { clearTimeout(timer); writeFileSync(join(runDir, 'result.json'), JSON.stringify(report, null, 2)); app.exit(code) }
