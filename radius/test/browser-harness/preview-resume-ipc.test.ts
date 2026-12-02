import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { PreviewVisibilityWatcher } from '../../src/main/features/browser-harness/preview/agent-browser-preview-scheduler'
import * as contracts from '../../src/shared/browser-harness/preview-contracts'
import { waitForPreviewResume } from '../../src/main/features/browser-harness/preview/preview-resume-waiter'
import { AgentBrowserPreviewStore } from '../../src/renderer/features/browser-harness/agent-browser-preview-store'

test('production resume snapshot requires visible chat and matching sender and resolves the current target owner', () => {
  const source = readFileSync(new URL('../../src/main/features/native-shell/native-browser-shell.ts', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('native-browser-shell.ts', source, ts.ScriptTarget.Latest, true)
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'getNativeBrowserShellPreviewResumeSnapshot')
  assert(declaration)
  const executable = ts.transpileModule(declaration.getText(ast), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const host = { id: 10 }, other = { id: 20 }
  let chatVisible = true, chatSender = host, targetOwner = 10
  const owner = (sender: typeof host) => ({ sender, state: { revision: 3 },
    latestGeometry: { nativeLayoutRevision: 4, sequence: 5 },
    sourceWindow: { isDestroyed: () => false, getBrowserTabs: () => sender.id === targetOwner ? [{ webContents: { id: 7 } }] : [],
      isVisible: () => true, isMinimized: () => false } })
  const owners = new Map([[10, owner(host)], [20, owner(other)]])
  Object.assign(host, { isDestroyed: () => false }); Object.assign(other, { isDestroyed: () => false })
  let known: boolean | null = false
  const module = { exports: {} as { getNativeBrowserShellPreviewResumeSnapshot: (sender: unknown, chat: number, targets: number[]) => contracts.BrowserHarnessPreviewResumeResponse | null } }
  new Function('exports', 'owners', 'getNativeBrowserShellCursorPresentation', 'ownerForSender', 'resolveNativeBrowserShellPreviewVisibility', 'activeProfileSpaceWindow', 'profileSpaceHost', executable)(
    module.exports, owners, () => ({ sender: chatSender, viewport: chatVisible ? {} : null }),
    (sender: typeof host) => owners.get(sender.id), () => known, (window: unknown) => window, (window: unknown) => window,
  )
  const snapshot = () => module.exports.getNativeBrowserShellPreviewResumeSnapshot(host, 100, [7])
  chatVisible = false; assert.equal(snapshot(), null)
  chatVisible = true; chatSender = other; assert.equal(snapshot(), null)
  chatSender = host; assert.equal(snapshot()?.targets[0]?.targetVisible, false)
  known = null; assert.equal(snapshot()?.targets[0]?.targetVisible, null)
  known = true; targetOwner = 20
  assert.equal(snapshot()?.targets[0]?.targetVisible, true)
  assert.match(snapshot()!.revision!, /20:3:4:5/, 'revision identifies the current owner after a window move')
  targetOwner = 30; assert.equal(snapshot()?.targets[0]?.targetVisible, null, 'destroyed/missing target is not offscreen')
})

test('main resume IPC validates sender and watched conversation/turn/targets, and ends authorization with the turn', async () => {
  const host = { id: 10 }, stranger = { id: 20 }
  let reads = 0
  const live = new Set([7, 8])
  const store = new AgentBrowserPreviewStore()
  const watcher = new PreviewVisibilityWatcher({ isVisible: id => live.has(id) ? false : null,
    send: (_lease, event) => store.setTargetVisible(event), setInterval: () => 1, clearInterval: () => {} })
  const lease = { requestId: 'r', turnId: 't', token: 'secret' }
  for (const targetWebContentsId of live) {
    const frame = { conversationId: 'chat', requestId: 'r', turnId: 't', sequence: targetWebContentsId, targetWebContentsId,
      targetVisible: false, dataUrl: 'data:image/png;base64,eA==', width: 1, height: 1, title: '', url: '', capturedAt: 0 }
    watcher.noteFrame(lease, frame); store.pushFrame(frame)
  }
  let handler: (event: { sender: unknown }, request: unknown) => unknown = () => { throw Error('Missing handler') }
  const imports: Record<string, unknown> = {
    electron: { ipcMain: { handle: (channel: string, callback: typeof handler) => { assert.equal(channel, contracts.BROWSER_HARNESS_PREVIEW_RESUME_CHANNEL); handler = callback } } },
    '@shared/browser-harness/preview-contracts': contracts,
    '../rpc/browser-harness-turn-registry': { getBrowserHarnessTurnByTurnId: (id: string) => id === 't' ? { requestId: 'r', webContents: host } : null },
    './agent-browser-preview': { ownsAgentBrowserPreviewTargets: watcher.ownsTargets.bind(watcher) },
    './preview-resume-waiter': { waitForPreviewResume },
    '@main/features/native-shell/native-browser-shell': {
      getNativeBrowserShellCursorPresentation: () => ({ sender: host }),
      subscribeNativeBrowserShellPresentation: () => () => {},
      getNativeBrowserShellPreviewResumeSnapshot: (_sender: unknown, chatId: number, targets: number[]) => {
        reads++; assert.equal(chatId, 100)
        return { revision: 'layout:7:sequence:9', targets: targets.map(targetWebContentsId => ({ targetWebContentsId, targetVisible: false })) }
      },
    },
  }
  const module = { exports: {} as { registerPreviewResumeHandler: () => void } }
  const source = readFileSync(new URL('../../src/main/features/browser-harness/preview/preview-resume-ipc.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', code)((id: string) => { assert(Object.hasOwn(imports, id), id); return imports[id] }, module, module.exports)
  module.exports.registerPreviewResumeHandler()
  const request = { epoch: 1, conversationId: 'chat', requestId: 'r', turnId: 't', targets: [7], chatWebContentsId: 100 }
  assert.deepEqual(await handler({ sender: host }, request), { epoch: 1, revision: 'layout:7:sequence:9', targets: [{ targetWebContentsId: 7, targetVisible: false }] })
  for (const override of [{ conversationId: 'foreign' }, { turnId: 'foreign' }, { requestId: 'foreign' }, { targets: [9] }, { epoch: -1 }, { targets: [] }]) {
    assert.equal(await handler({ sender: host }, { ...request, ...override }), null)
  }
  assert.equal(await handler({ sender: stranger }, request), null)
  assert.equal(reads, 1, 'invalid requests never query native geometry')
  live.delete(7); watcher.poll()
  assert.equal(await handler({ sender: host }, request), null, 'destroyed target loses authorization')
  assert.equal(await handler({ sender: host }, { ...request, targets: [7, 8] }), null, 'mixed stale scope is still rejected')
  const targets = store.get('chat')!.tiles.map(tile => tile.targetWebContentsId)
  assert.deepEqual(targets, [8], 'trusted watcher retirement repaired the cached scope')
  assert.deepEqual(await handler({ sender: host }, { ...request, targets }), {
    epoch: 1, revision: 'layout:7:sequence:9', targets: [{ targetWebContentsId: 8, targetVisible: false }],
  })
  assert.equal(await handler({ sender: stranger }, { ...request, targets }), null, 'retirement does not weaken the sender fence')
  assert.equal(await handler({ sender: host }, { ...request, targets: [9], targetClosed: true }), null, 'a caller cannot claim retirement or ownership')
  assert.equal(reads, 2, 'only authorized live targets reach native geometry')
  watcher.end(lease)
  assert.equal(await handler({ sender: host }, { ...request, targets }), null, 'ended turn cannot query the survivor')
  store.reset()
})
