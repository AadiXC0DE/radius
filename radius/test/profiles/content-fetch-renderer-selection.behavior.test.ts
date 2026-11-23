import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

// Replaces the removed nux-renderer-routing extraction tests. Those executed
// pickRendererWebContents, which b16b961d54 replaced with a candidate list. This
// runs the real ipc-bridge module with a fake Electron and asserts which shell
// renderers a page read is offered to, and in what order.

const require = createRequire(import.meta.url)
const ts: typeof import('typescript') = require('typescript')
const root = resolve(import.meta.dirname, '../..')

type FakeContents = { id: number; destroyed: boolean; isDestroyed(): boolean }
type FakeWindow = { id: number; destroyed: boolean; webContents: FakeContents; isDestroyed(): boolean }

function makeWindow(id: number): FakeWindow {
  return {
    id, destroyed: false, isDestroyed() { return this.destroyed },
    webContents: { id, destroyed: false, isDestroyed() { return this.destroyed } },
  }
}

function fixture() {
  // A Space host window shows a selected hidden runtime; inactive is another
  // runtime of the same host; standalone is an ordinary window; settings has
  // no shell runtime at all.
  const host = makeWindow(1), selected = makeWindow(2), inactive = makeWindow(3)
  const standalone = makeWindow(4), settings = makeWindow(5)
  const windows: FakeWindow[] = [host, selected, inactive, standalone, settings]
  let focused: FakeWindow | null = host
  let active = selected
  let transport: ((request: unknown) => Promise<unknown>) | null = null
  let offered: FakeContents[] = []

  const electron = {
    BrowserWindow: { getFocusedWindow: () => focused, getAllWindows: () => windows },
    ipcMain: { on() {}, removeListener() {}, handle() {}, removeHandler() {} },
  }
  const source = readFileSync(resolve(root, 'src/main/lib/content-fetch/ipc-bridge.ts'), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText
  const module = { exports: {} as { installContentFetchIpcBridge: () => () => void } }
  const deps: Record<string, unknown> = {
    electron,
    '../../../shared/content-fetch/tab-attachment-contracts.ts': {},
    './content-fetch-controller.ts': {
      setRendererTransport: (next: typeof transport) => { transport = next },
      fetchTabAttachment: async () => undefined,
    },
    './debug-log.ts': { tabContextDebugLog() {} },
    './content-prefetcher.ts': { getContentPrefetcher: () => ({ enqueue: async () => undefined }) },
    './extract-routing.ts': {
      requestFromOwningWindow: async (candidates: FakeContents[]) => { offered = candidates; return { ok: true } },
    },
    './feature-flags.ts': { getTabContextFlag: () => false },
    './conversation-sources-registry.ts': { snapshotSources: () => [] },
    '../browser-shell-windows': {
      browserShellWindowForWindow: (window: FakeWindow | null) => {
        if (!window || window.destroyed || window === settings) return null
        return [host, selected, inactive].includes(window) ? active : window
      },
    },
  }
  runInNewContext(output, {
    module, exports: module.exports, console, setTimeout, clearTimeout,
    require(id: string) {
      if (Object.hasOwn(deps, id)) return deps[id]
      throw new Error(`Uninjected dependency: ${id}`)
    },
  }, { filename: 'ipc-bridge.ts' })
  const uninstall = module.exports.installContentFetchIpcBridge()

  return {
    host, selected, inactive, standalone, settings, windows, uninstall,
    focus: (window: FakeWindow | null) => { focused = window },
    select: (window: FakeWindow) => { active = window },
    async offeredTo(): Promise<number[]> {
      assert.ok(transport, 'installing the bridge registers a renderer transport')
      await transport({ requestId: 'r1', tabId: 1 })
      return Array.from(offered, (contents) => contents.id)
    },
  }
}

test('a read from a background window goes to the Space host\'s selected runtime, never the empty host', async () => {
  const h = fixture()
  try {
    h.focus(null)
    assert.deepEqual(await h.offeredTo(), [h.selected.id, h.standalone.id])
    h.select(h.inactive)
    assert.deepEqual(await h.offeredTo(), [h.inactive.id, h.standalone.id])
  } finally { h.uninstall() }
})

test('the focused window\'s shell is offered the read first, each shell only once', async () => {
  const h = fixture()
  try {
    assert.deepEqual(await h.offeredTo(), [h.selected.id, h.standalone.id])
    h.focus(h.standalone)
    assert.deepEqual(await h.offeredTo(), [h.standalone.id, h.selected.id])
  } finally { h.uninstall() }
})

test('settings windows, destroyed runtimes and destroyed renderer contents are skipped', async () => {
  const h = fixture()
  try {
    h.focus(h.settings)
    h.windows.unshift(h.settings)
    h.selected.destroyed = true
    assert.deepEqual(await h.offeredTo(), [h.standalone.id])
    h.selected.destroyed = false
    h.selected.webContents.destroyed = true
    assert.deepEqual(await h.offeredTo(), [h.standalone.id])
    h.standalone.destroyed = true
    assert.deepEqual(await h.offeredTo(), [])
  } finally { h.uninstall() }
})
