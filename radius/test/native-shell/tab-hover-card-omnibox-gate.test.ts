import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as contracts from '../../src/shared/tab-hover-card/contracts'
import * as previewItems from '../../src/main/features/tabs/tab-hover-card-preview-items'
import type * as Coordinator from '../../src/main/features/browser-surfaces/native-surface-coordinator'
import * as rampartPreviewPolicyState from '../../src/main/features/rampart/preview-policy-state'

function load<T>(file: string, dependencies: Record<string, unknown>): T {
  const source = readFileSync(resolve(import.meta.dirname, '../..', file), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  runInNewContext(code, { exports, console, process: { env: {} }, require: (name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
    return dependencies[name]
  } })
  return exports as T
}

function harness(route: 'swift' | 'legacy' | 'fallback') {
  type Sender = EventEmitter & { id: number; isDestroyed: () => boolean; send: () => void }
  const sender = (id: number): Sender => Object.assign(new EventEmitter(), {
    id, isDestroyed: () => false, send() {},
  })
  const calls: string[] = []
  const payloads: contracts.TabHoverCardShowRequest[] = []
  type Handler = (event: { sender: Sender }, request: contracts.TabHoverCardShowRequest) => boolean
  const handlers = new Map<string, Handler>()
  const electron = {
    app: { isReady: () => false },
    BrowserWindow: { fromWebContents: (contents: Sender) => ({
      id: contents.id, isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8),
    }) },
    ipcMain: { handle: (channel: string, handler: Handler) => {
      handlers.set(channel, handler)
    } },
  }
  const coordinator = load<typeof Coordinator>('src/main/features/browser-surfaces/native-surface-coordinator.ts', {
    electron,
    '../../lib/app-active': { isAppActive: () => true },
    // No Space presentation installed: both helpers return the window itself.
    '../profiles/window-manager/profile-space-presentation': {
      profileSpaceHost: <W,>(window: W) => window,
      activeProfileSpaceWindow: <W,>(window: W) => window,
    },
  })
  const bridge = (name: string) => ({
    isAvailable: () => true,
    isTabHoverCardAvailable: () => route !== 'legacy',
    showTabHoverCard: (...args: unknown[]) => {
      calls.push(`${name}:show`)
      payloads.push(args[name === 'swift' ? 1 : 2] as contracts.TabHoverCardShowRequest)
      return name !== 'swift' || route !== 'fallback'
    },
    hideTabHoverCard: () => { calls.push(`${name}:hide`); return true },
    updateTabHoverCard: (...args: unknown[]) => {
      calls.push(`${name}:update`)
      payloads.push(args[1] as contracts.TabHoverCardShowRequest)
      return true
    },
  })
  load<{ registerTabHoverCardHandlers: () => void }>('src/main/features/tabs/tab-hover-card.ts', {
    electron,
    '@main/features/browser-surfaces/native-surface-coordinator': coordinator,
    '@main/features/native-shell/native-browser-shell-bridge': { getNativeBrowserShellBridge: () => bridge('swift') },
    '@main/features/native-shell/native-browser-shell': { getNativeBrowserShellIdForWebContents: () => 'shell' },
    '@main/features/tabs/native-tab-hover-card-bridge': { getNativeTabHoverCardBridge: () => bridge('legacy') },
    '@main/features/tabs/tab-hover-card-preview-items': previewItems,
    '@shared/tab-hover-card/contracts': contracts,
    '../rampart/preview-policy-state': rampartPreviewPolicyState,
  }).registerTabHoverCardHandlers()
  const request: contracts.TabHoverCardShowRequest = {
    promptId: 'hover', anchorRect: { x: 0, y: 0, width: 200, height: 32 },
    title: 'Fixture page', url: 'https://fixture.test', host: 'fixture.test',
    presentationTarget: 'native-shell-sidebar',
  }
  const first = sender(1), second = sender(2)
  return {
    calls, coordinator, payloads, request,
    invoke: (channel: string, otherWindow = false) => handlers.get(channel)!(
      { sender: otherWindow ? second : first },
      otherWindow ? { ...request, promptId: 'other-window' } : request,
    ),
  }
}

test('omnibox blocks queued hover shows and updates before Swift or legacy fallback presentation', () => {
  for (const route of ['swift', 'legacy', 'fallback'] as const) {
    const h = harness(route)
    assert.equal(h.invoke(contracts.TAB_HOVER_CARD_SHOW_CHANNEL), true, route)
    const shows = [...h.calls]
    h.coordinator.enterNativeBrowserSurface(1, { kind: 'omnibar', token: 'address' })
    assert.equal(h.invoke(contracts.TAB_HOVER_CARD_SHOW_CHANNEL), false, route)
    assert.deepEqual(h.calls, shows, 'A suppressed Swift request must not reach legacy fallback')
    assert.equal(h.invoke(contracts.TAB_HOVER_CARD_UPDATE_CHANNEL), false, route)
    assert.equal(h.calls.at(-1), `${route === 'swift' ? 'swift' : 'legacy'}:hide`)
    assert.equal(h.invoke(contracts.TAB_HOVER_CARD_SHOW_CHANNEL, true), true, 'Other windows remain independent')
    assert.equal(h.coordinator.leaveNativeBrowserSurface(1, 'omnibar', 'stale', 'completed'), false)
    assert.equal(h.invoke(contracts.TAB_HOVER_CARD_SHOW_CHANNEL), false)
    assert.equal(h.coordinator.leaveNativeBrowserSurface(1, 'omnibar', 'address', 'completed'), true)
    assert.equal(h.invoke(contracts.TAB_HOVER_CARD_SHOW_CHANNEL), true, 'Fresh hover resumes after closing')
    h.invoke(contracts.TAB_HOVER_CARD_HIDE_CHANNEL)
    h.invoke(contracts.TAB_HOVER_CARD_HIDE_CHANNEL, true)
  }
})

test('main forwards the bounded split layout on show and update and preserves omitted versus cleared previews', () => {
  const h = harness('swift')
  const panes: contracts.TabHoverPreviewPane[] = [
    { tabId: 1, title: 'Left', rect: { x: 0, y: 0, width: 0.4, height: 1 }, previewDataUri: 'data:image/png;base64,aW1hZ2U=' },
    { tabId: 2, title: 'Right', rect: { x: 0.4, y: 0, width: 0.6, height: 1 }, previewDataUri: 'https://external.test/image.png' },
  ]
  h.request.previewPanes = panes
  assert.equal(h.invoke(contracts.TAB_HOVER_CARD_SHOW_CHANNEL), true)
  const normalized = contracts.normalizeTabHoverPreviewPanes(panes)
  assert.deepEqual(h.payloads.at(-1)?.previewPanes, normalized)
  assert.equal(h.payloads.at(-1)?.previewPanes?.[1].previewDataUri, null)
  assert.equal(h.invoke(contracts.TAB_HOVER_CARD_UPDATE_CHANNEL), true)
  assert.deepEqual(h.payloads.at(-1)?.previewPanes, normalized)
  delete h.request.previewPanes
  h.invoke(contracts.TAB_HOVER_CARD_UPDATE_CHANNEL)
  assert.equal(Object.hasOwn(h.payloads.at(-1)!, 'previewPanes'), false)
  h.request.previewPanes = null
  h.invoke(contracts.TAB_HOVER_CARD_UPDATE_CHANNEL)
  assert.equal(h.payloads.at(-1)?.previewPanes, null)
  h.request.previewPanes = [{ ...panes[0], rect: { x: 0, y: 0, width: 2, height: 1 } }, panes[1]]
  h.invoke(contracts.TAB_HOVER_CARD_UPDATE_CHANNEL)
  assert.equal(h.payloads.at(-1)?.previewPanes, null)
  h.invoke(contracts.TAB_HOVER_CARD_HIDE_CHANNEL)
})
