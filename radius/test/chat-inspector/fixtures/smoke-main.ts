import { app, BrowserWindow, ipcMain, screen } from 'electron'
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { ChatInspectorService } from '../../../src/main/lib/chat/chat-inspector-service'
import { InspectorAttachmentStore } from '../../../src/main/lib/chat/inspector-attachments'
import { openAgentChatDatabase } from '../../../src/main/lib/chat/chat-sqlite'
import { registerChatInspectorHandlers } from '../../../src/main/lib/chat/chat-inspector-ipc'
import { normalizeGitHubPullRequest } from '../../../src/main/lib/chat/inspector-git'
import { parsePullRequestUrl } from '../../../src/shared/chat/inspector'

async function main() {
const output = process.env.INSPECTOR_SMOKE_OUTPUT!
app.setPath('userData', path.join(output, 'profile'))
app.dock?.hide()
const deadline = setTimeout(() => { console.error('Inspector smoke timed out'); app.exit(1) }, 60_000)
await app.whenReady()
const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
assert.ok(display, 'Requires a leased virtual display')
assert.ok(Number(process.env.CODEX_VIRTUAL_DISPLAY_REFRESH_HZ) >= 100)
assert.equal(display.bounds.x, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X))
assert.equal(display.bounds.width, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH))
const identity = parsePullRequestUrl('https://github.com/example/project/pull/42')!
let failing = false
const db = openAgentChatDatabase({ dbPath: ':memory:' })
const store = new InspectorAttachmentStore(db)
store.add('inspector-smoke', { kind: 'file', key: '/fixture/report.md', target: '/fixture/report.md', label: 'Implementation notes.md', createdAt: Date.now() })
const service = new ChatInspectorService({ store, threadId: () => null, projectPath: () => '/fixture/worktree',
  readWorkspace: async () => ({ path: '/fixture/worktree', branch: 'codex/chat-inspector', repository: 'github.com/example/project', isWorktree: true, headSha: 'head', changedFiles: 8, additions: 214, deletions: 37 }),
  discover: async () => [identity], readPullRequest: async () => normalizeGitHubPullRequest(identity, {
    title: 'Add chat inspector and tab status', state: 'OPEN', isDraft: false, headRefName: 'codex/chat-inspector', baseRefName: 'nightly', headRefOid: 'head', baseRefOid: 'base',
    headRepository: { nameWithOwner: 'example/project' }, mergeable: 'MERGEABLE', mergeStateStatus: failing ? 'BLOCKED' : 'CLEAN', reviewDecision: 'APPROVED', additions: 214, deletions: 37, changedFiles: 8,
    commits: { nodes: [{ commit: { oid: 'head', statusCheckRollup: { contexts: { totalCount: 1, nodes: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: failing ? 'FAILURE' : 'SUCCESS' }] } } } }] },
  }),
})
registerChatInspectorHandlers(service)
const actions: unknown[] = []
ipcMain.handle('inspector-smoke:record', (_event, value) => { actions.push(value) })
const win = new BrowserWindow({ x: display.bounds.x + 40, y: display.bounds.y + 40, width: 1280, height: 860, show: false,
  webPreferences: { preload: path.join(process.env.INSPECTOR_SMOKE_FIXTURES!, 'smoke-preload.cjs'), contextIsolation: true, sandbox: true } })
win.webContents.on('console-message', (_event, level, message) => { if (level >= 2) console.error(message) })
await win.loadFile(path.join(output, 'index.html'))
assert.equal(screen.getDisplayMatching(win.getBounds()).id, display.id)
win.showInactive()
async function waitFor(expression: string) {
  for (let i = 0; i < 100; i++) {
    if (await win.webContents.executeJavaScript(expression)) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out: ${expression}`)
}
async function click(label: string) { await win.webContents.executeJavaScript(`document.querySelector('button[aria-label=${JSON.stringify(label)}]').click()`) }
async function toggleSection(label: string) {
  await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.chat-inspector-section > summary')).find(s => s.textContent.includes(${JSON.stringify(label)})).click()`)
}
try {
  await waitFor('document.body.innerText.includes("Ready to merge")')
  assert.ok(await win.webContents.executeJavaScript('document.querySelector(".chat-inspector-body").getBoundingClientRect().height < 220'), 'Default card should be a short summary')
  assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".chat-inspector details[open]").length'), 0)
  assert.equal(await win.webContents.executeJavaScript('getComputedStyle(document.querySelector(".chat-inspector-toggle")).display'), 'none')
  assert.equal(await win.webContents.executeJavaScript('document.querySelector(".chat-inspector").innerText.includes("Updated")'), false)
  for (const width of [1080, 1280, 1600]) {
    win.setContentSize(width, 820)
    await waitFor(`window.innerWidth === ${width}`)
    const layout = await win.webContents.executeJavaScript(`(() => {
      const parent = document.querySelector('.codex-subagent-parent').getBoundingClientRect();
      const content = document.querySelector('.codex-subagent-parent-content').getBoundingClientRect();
      const panel = document.querySelector('.chat-inspector-body');
      const card = panel.getBoundingClientRect();
      const composer = document.querySelector('.composer').getBoundingClientRect();
      return { width: parent.width, contentWidth: content.width, top: card.top-parent.top, right: parent.right-card.right,
        composerRight: composer.right, panelLeft: card.left, shadow: getComputedStyle(panel).boxShadow };
    })()`)
    assert.equal(layout.contentWidth, width - 280, 'The panel gets a dedicated column')
    assert.ok(layout.composerRight < layout.panelLeft, 'The panel stays clear of the composer')
    assert.equal(layout.top, 6)
    assert.equal(layout.right, 16)
    assert.notEqual(layout.shadow, 'none')
  }
  win.setContentSize(1280, 820)
  await waitFor('window.innerWidth === 1280')
  await mkdir(output, { recursive: true })
  await writeFile(path.join(output, 'wide.png'), (await win.webContents.capturePage()).toPNG())
  const cardBounds = await win.webContents.executeJavaScript('(() => { const r = document.querySelector(".chat-inspector-body").getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) } })()')
  await writeFile(path.join(output, 'compact-card.png'), (await win.webContents.capturePage(cardBounds)).toPNG())
  await win.webContents.executeJavaScript(`document.body.style.cssText = '--theme-fg-primary:#ecebe8;--theme-fg-secondary:#bab7b0;--theme-fg-muted:#95918a;--theme-border-default:#3d3a36;--chat-surface-elevated:#242321;--theme-surface-hover:#33312e;background:#191817;color:#ecebe8'`)
  await writeFile(path.join(output, 'compact-card-dark.png'), (await win.webContents.capturePage(cardBounds)).toPNG())
  await win.webContents.executeJavaScript('document.body.style.cssText = ""')
  failing = true; await click('Chat detail options'); await click('Refresh status')
  await waitFor('document.body.innerText.includes("Checks failed")')
  await click('Chat detail options')
  await toggleSection('Subagents')
  await waitFor('document.querySelector(".chat-inspector").innerText.includes("Atlas")')
  await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Atlas')).click()`)
  assert.deepEqual(actions[0], { child: 'child-1' })
  await toggleSection('Subagents')
  await toggleSection('PR #42')
  await waitFor('document.querySelector(".chat-inspector").innerText.includes("Checks: failed")')
  await click('Open PR #42')
  assert.deepEqual(actions[1], { target: identity.url })
  await toggleSection('PR #42')
  await toggleSection('Attachments')
  await waitFor('document.querySelector(".chat-inspector").innerText.includes("Implementation notes.md")')
  assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".chat-inspector-attachment-link").length'), 1, 'Do not repeat PRs in attachments')
  await click('Detach Implementation notes.md')
  await waitFor('!document.body.innerText.includes("Implementation notes.md")')
  const loaded = await service.request({ action: 'get', conversationId: 'inspector-smoke' })
  assert.equal(loaded.attachments.some(a => a.kind === 'file'), false)
  assert.equal(await win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify('input[aria-label="Draft message"]')}).value`), 'Keep my draft')
  win.setContentSize(900, 780)
  await waitFor("window.innerWidth === 900")
  await waitFor('getComputedStyle(document.querySelector(".chat-inspector-body")).display === "none"')
  assert.equal(await win.webContents.executeJavaScript(`(() => {
    const toggle = document.querySelector('.chat-inspector-toggle');
    return toggle.textContent.trim() === '' && !!toggle.querySelector('svg')
      && document.getElementById(toggle.getAttribute('aria-controls')).classList.contains('chat-inspector-body');
  })()`), true, 'Compact chats use one icon-only panel toggle')
  await click('Chat details')
  await waitFor('getComputedStyle(document.querySelector(".chat-inspector-body")).display !== "none"')
  for (const width of [900, 640, 480]) {
    win.setContentSize(width, 780)
    await waitFor(`window.innerWidth === ${width}`)
    assert.equal(await win.webContents.executeJavaScript(`(() => {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const parent = bounds('.codex-subagent-parent');
      const chat = bounds('.codex-subagent-parent-content');
      const panel = bounds('.chat-inspector-body');
      const composer = bounds('.composer');
      return chat.width < parent.width && chat.right < panel.left && composer.right < panel.left;
    })()`), true, `The open inspector reserves space beside the chat and composer at ${width}px`)
  }
  win.setContentSize(900, 780)
  await waitFor("window.innerWidth === 900")
  await writeFile(path.join(output, 'narrow.png'), (await win.webContents.capturePage()).toPNG())
  await toggleSection('Plan')
  await waitFor('document.querySelector(".chat-inspector").innerText.includes("Verify inspector behavior")')
  await click('Chat detail options'); await click('Refresh status')
  await waitFor('!document.querySelector("button[aria-label=\\"Refresh status\\"]").disabled')
  assert.equal(await win.webContents.executeJavaScript('document.querySelector(".chat-inspector").innerText.includes("Verify inspector behavior")'), true, 'Refresh preserves disclosure state')
  await click('Chat detail options')
  await win.webContents.executeJavaScript(`document.querySelector('[aria-label="Chat detail options"]').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await waitFor('getComputedStyle(document.querySelector(".chat-inspector-body")).display === "none"')
  assert.equal(await win.webContents.executeJavaScript('document.querySelector(".codex-subagent-parent-content").getBoundingClientRect().width'), 900,
    'Closing the inspector restores the full chat width')
  await waitFor('document.activeElement.className === "chat-inspector-toggle"')
  assert.equal(await win.webContents.executeJavaScript('document.activeElement.className'), 'chat-inspector-toggle')
  await click('Chat details')
  await waitFor('document.querySelector(".chat-inspector-toggle").getAttribute("aria-expanded") === "true"')
  await click('Chat details')
  await waitFor('getComputedStyle(document.querySelector(".chat-inspector-body")).display === "none"')
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ ok: true, checks: ['trusted IPC', 'compact card under 220px', 'details collapsed by default', 'no duplicate PR attachment', 'live PR change', 'subagent drilldown', 'PR open', 'durable detach', 'draft preservation', 'compact inspector reflows the chat and composer', 'disclosure persistence', 'focus restoration'], cardBounds, actions, display }, null, 2))
  console.log('Inspector Electron smoke passed')
  clearTimeout(deadline); win.destroy(); service.close(); app.exit(0)
} catch (error) { console.error(error); clearTimeout(deadline); app.exit(1) }
}
void main().catch(error => { console.error(error); app.exit(1) })
