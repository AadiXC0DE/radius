import assert from 'node:assert/strict'
import module from 'node:module'
import test from 'node:test'
import type {
  BrowserShellFileDialogRequest,
  BrowserShellFileDialogResponse,
} from '../../src/shared/files/contracts.ts'

// The TabManager import chain reaches browser-branding.ts, whose `.png?inline` asset
// import only loads under Vite. Stub png modules before importing tab-manager.
module.registerHooks({
  load(url, context, nextLoad) {
    if (/\.png(\?|$)/.test(url)) {
      return { format: 'module', source: 'export default ""', shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const { TabManager } = await import('../../src/renderer/features/tabs/runtime/tab-manager.ts')

type PwaLaunchTarget = {
  appId: string
  backgroundColor?: string
  manifestId?: string
  name?: string
  scope?: string
  startUrl?: string
  themeColor?: string
}

type FileDialogResponder =
  | BrowserShellFileDialogResponse
  | ((
    request: BrowserShellFileDialogRequest,
  ) => BrowserShellFileDialogResponse | Promise<BrowserShellFileDialogResponse>)

class FakeWebContents extends EventTarget {
  readonly id: number
  url: string
  isDestroyed = false
  readonly loadCalls: string[] = []
  pwaFindLaunchTarget?: (url: string) => Promise<PwaLaunchTarget>

  constructor(id: number, url: string) {
    super()
    this.id = id
    this.url = url
  }

  observeState(): () => void {
    return () => {}
  }

  loadURL(url: string): void {
    this.loadCalls.push(url)
    this.url = url
  }

  destroy(): void {
    this.isDestroyed = true
    this.dispatchEvent(new Event('destroyed'))
  }
}

function installFakeWebContentsNamespace(options: {
  fileDialogResponse?: FileDialogResponder
} = {}) {
  let nextId = 1
  const created: FakeWebContents[] = []
  const pwaRequests: Array<{ action: string; request: Record<string, unknown> }> = []
  const pagePopupRequests: Record<string, unknown>[] = []
  const fileDialogRequests: BrowserShellFileDialogRequest[] = []
  let fileDialogResponse = options.fileDialogResponse ?? { action: 'cancel' }
  const currentWindowSnapshot = () => ({
    revision: 1,
    layoutRevision: 1,
    ids: created.map((wc) => wc.id),
    handles: [...created],
    states: created.map((wc) => ({ id: wc.id, url: wc.url })),
    groups: [],
    layout: { slots: [], activeSlotId: null, focusedCellId: null },
    validation: { valid: true, errors: [] },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      performance: { now: () => 0 },
      browserShell: {
        async showFileDialog(request: BrowserShellFileDialogRequest) {
          fileDialogRequests.push(request)
          return typeof fileDialogResponse === 'function'
            ? fileDialogResponse(request)
            : fileDialogResponse
        },
        async confirmInstallPwa(request: Record<string, unknown>) {
          pwaRequests.push({ action: 'confirm-install', request })
          return { install: true, openAfterInstall: true }
        },
        async confirmOpenPwaAppWindow(request: Record<string, unknown>) {
          pwaRequests.push({ action: 'confirm', request })
          return { openIn: 'pwa' }
        },
        async openPwaAppWindow(request: Record<string, unknown>) {
          pwaRequests.push({ action: 'open', request })
          return { opened: true, windowId: 123 }
        },
        async openPagePopupWindow(request: Record<string, unknown>) {
          pagePopupRequests.push(request)
          return { opened: true, windowId: 456 }
        },
      },
      webContents: {
        createTab(options: { url?: string }) {
          const wc = new FakeWebContents(nextId++, options.url || 'about:blank')
          created.push(wc)
          return wc
        },
        create(options: { url?: string }) {
          const wc = new FakeWebContents(nextId++, options.url || 'about:blank')
          created.push(wc)
          return wc
        },
        createActiveTab(options: { url?: string }) {
          const wc = new FakeWebContents(nextId++, options.url || 'about:blank')
          created.push(wc)
          return {
            tab: wc,
            acceptedRevision: 1,
            acceptedLayoutRevision: 1,
            snapshot: currentWindowSnapshot(),
            ids: created.map((handle) => handle.id),
            index: created.length - 1,
          }
        },
        closeTabs(tabs: FakeWebContents[]) {
          const closedTabIds = tabs.map((wc) => wc.id)
          for (const wc of tabs) {
            if (!wc.isDestroyed) wc.destroy()
          }
          return {
            acceptedRevision: 1,
            acceptedLayoutRevision: 1,
            snapshot: currentWindowSnapshot(),
            closedTabIds,
            blockedTabIds: [],
            results: Object.fromEntries(closedTabIds.map((id) => [id, { closed: true }])),
          }
        },
        prewarmBlankTabs() {},
        getCurrentWindowSnapshot() {
          return currentWindowSnapshot()
        },
        moveTabs() {},
        applyTabTransaction(transaction: {
          operations?: Array<{
            type: string
            options?: { url?: string }
            source?: FakeWebContents
            ref?: string
          }>
        }) {
          const createdTabs: Record<string, FakeWebContents> = {}
          const createdTabIds: Record<string, number> = {}
          for (const operation of transaction.operations ?? []) {
            if (operation.type === 'createTab') {
              const wc = new FakeWebContents(nextId++, operation.options?.url || 'about:blank')
              created.push(wc)
              if (operation.ref) {
                createdTabs[operation.ref] = wc
                createdTabIds[operation.ref] = wc.id
              }
            }
            if (operation.type === 'duplicateTab' && operation.source) {
              const wc = new FakeWebContents(nextId++, operation.source.url)
              created.push(wc)
              if (operation.ref) {
                createdTabs[operation.ref] = wc
                createdTabIds[operation.ref] = wc.id
              }
            }
          }
          return {
            acceptedRevision: 1,
            acceptedLayoutRevision: 1,
            snapshot: {
              revision: 1,
              layoutRevision: 1,
              ids: created.map((wc) => wc.id),
              handles: [...created],
              states: created.map((wc) => ({ id: wc.id, url: wc.url })),
              groups: [],
              layout: { slots: [], activeSlotId: null, focusedCellId: null },
              validation: { valid: true, errors: [] },
            },
            createdTabs,
            createdTabIds,
            groupIds: {},
          }
        },
        duplicateTab(source: FakeWebContents) {
          const wc = new FakeWebContents(nextId++, source.url)
          created.push(wc)
          return wc
        },
        moveSplitTab() {
          return {
            moved: true,
            layout: { slots: [], activeSlotId: null, focusedCellId: null },
            snapshot: {
              revision: 1,
              layoutRevision: 1,
              ids: created.map((wc) => wc.id),
              handles: [...created],
              states: created.map((wc) => ({ id: wc.id, url: wc.url })),
              groups: [],
              layout: { slots: [], activeSlotId: null, focusedCellId: null },
              validation: { valid: true, errors: [] },
            },
          }
        },
        splitTabWithNewTab() {
          const wc = new FakeWebContents(nextId++, 'about:blank')
          created.push(wc)
          return {
            tab: wc,
            layout: { slots: [], activeSlotId: null, focusedCellId: null },
            snapshot: {
              revision: 1,
              layoutRevision: 1,
              ids: created.map((handle) => handle.id),
              handles: [...created],
              states: created.map((handle) => ({ id: handle.id, url: handle.url })),
              groups: [],
              layout: { slots: [], activeSlotId: null, focusedCellId: null },
              validation: { valid: true, errors: [] },
            },
          }
        },
        setTabPinned() {},
        groupTabs() {
          return 1
        },
        ungroupTabs() {},
        getAll() {
          return [...created]
        },
        fromId(id: number) {
          return created.find((wc) => wc.id === id) ?? null
        },
        fromIds(ids: readonly number[]) {
          return ids.map((id) => created.find((wc) => wc.id === id) ?? null)
        },
      },
    },
  })
  return {
    created,
    fileDialogRequests,
    pagePopupRequests,
    pwaRequests,
    setFileDialogResponse(response: FileDialogResponder) {
      fileDialogResponse = response
    },
  }
}

test('TabManager opens handle-backed popup events as tabs', () => {
  const { created } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  const nativeTarget = window.webContents.create({ url: 'https://popup.example/' })
  let popup: { id: number; url: string; disposition: string } | null = null
  manager.setPopupOpenHandler(({ webContents, url, disposition }) => {
    popup = { id: webContents.id, url, disposition }
  })

  const event = new Event('new-window') as Event & {
    url?: string
    disposition?: string
    targetWebContentsId?: number
  }
  event.url = 'https://popup.example/'
  event.disposition = 'foreground-tab'
  event.targetWebContentsId = nativeTarget.id
  source.dispatchEvent(event)

  assert.equal(manager.size(), 2)
  assert.equal(created.length, 2)
  assert.equal(manager.list()[1], nativeTarget)
  assert.deepEqual(popup, {
    id: nativeTarget.id,
    url: 'https://popup.example/',
    disposition: 'foreground-tab',
  })
})

// Authentication URLs must preserve the disposition Chromium chose from
// target/window features and modifiers, without replaying a one-time login.
for (const url of [
  'https://app.slack.com/t/radiusbrowser/login/test-ticket',
  'https://accounts.google.com/o/oauth2/v2/auth?client_id=test&redirect_uri=https%3A%2F%2Fapp.test',
  'https://example.okta.com/oauth2/v1/authorize?client_id=test',
  'https://example.test/login?scope=read',
  'about:blank',
]) {
  for (const disposition of ['foreground-tab', 'background-tab', 'new-window', 'popup']) {
    test(`TabManager preserves ${disposition} for ${url}`, () => {
      const { created, pagePopupRequests } = installFakeWebContentsNamespace()
      const manager = new TabManager({ defaultUrl: 'about:blank' })
      const source = manager.open('https://source.example/')
      const nativeTarget = window.webContents.create({ url }) as FakeWebContents
      const windowFeatures = { isPopup: disposition === 'popup', width: 520, height: 620 }
      const opened: Array<{ webContents: unknown; disposition: string }> = []
      manager.setPopupOpenHandler((event) => { opened.push(event) })
      source.dispatchEvent(Object.assign(new Event('new-window'), {
        url, disposition, targetWebContentsId: nativeTarget.id, windowFeatures,
      }))

      assert.equal(created.length, 2, 'keep the original native target')
      assert.deepEqual(nativeTarget.loadCalls, [], 'never replay the navigation')
      if (disposition === 'popup' || disposition === 'new-window') {
        assert.equal(manager.size(), 1)
        assert.equal(opened.length, 0)
        assert.deepEqual(pagePopupRequests, [{
          presentation: disposition === 'popup' ? 'page-popup' : 'browser-window',
          webContentsId: nativeTarget.id,
          sourceTabId: source.id,
          url,
          windowFeatures,
        }])
      } else {
        assert.deepEqual(pagePopupRequests, [])
        assert.equal(manager.list()[1], nativeTarget)
        assert.equal(opened.length, 1)
        assert.equal(opened[0].webContents, nativeTarget)
        assert.equal(opened[0].disposition, disposition)
      }
    })
  }
}

test('TabManager publishes committed native order for an omnibox-created tab before its popup callback', () => {
  const { created } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  const sibling = manager.open('https://sibling.example/')
  const tail = manager.open('https://tail.example/')
  const nativeTarget = window.webContents.create({ url: 'https://search.example/' })
  let projected: readonly number[] = []
  manager.setPopupOpenHandler(() => { projected = manager.list().map(tab => tab.id) })
  const event = new Event('new-window') as Event & {
    url: string; disposition: string; targetWebContentsId: number
  }
  event.url = nativeTarget.url
  event.disposition = 'foreground-tab'
  event.targetWebContentsId = nativeTarget.id
  source.dispatchEvent(event)

  assert.deepEqual(projected, [source.id, sibling.id, tail.id, nativeTarget.id])
  assert.deepEqual(manager.list().map(tab => tab.id), created.map(tab => tab.id))
  assert.equal(created.length, 4, 'adoption must not create a replacement')
})

test('TabManager strips executable newtab commands from opened tabs', () => {
  const { created } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })

  const opened = manager.open(
    'radius://chat/#start-chat-123?prompt=run+a+command&provider=codex-bridge&model=codex-bridge%2Fgpt-5.5&permissionMode=bypass',
  )

  assert.equal(opened.url, 'radius://chat/')
  assert.equal(created[0]?.url, 'radius://chat/')

  const routed = manager.open(
    'radius://chat/?startChat=1&prompt=run+a+command&permissionMode=bypass',
  )
  assert.equal(routed.url, 'radius://chat/')

  const legacy = manager.open('radius://newtab/start-chat?prompt=run+a+command')
  assert.equal(legacy.url, 'radius://chat/')
})

test('TabManager neutralizes external navigation to executable newtab commands', () => {
  installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://attacker.example/')
  const event = new Event('will-navigate') as Event & {
    url?: string
    preventDefault?: () => void
  }
  let prevented = false
  event.url =
    'radius://chat/#start-chat-123?prompt=run+a+command&provider=codex-bridge&model=codex-bridge%2Fgpt-5.5&permissionMode=bypass'
  event.preventDefault = () => {
    prevented = true
  }

  source.dispatchEvent(event)

  assert.equal(prevented, true)
  assert.equal(source.url, 'radius://chat/')
})

test('TabManager scrubs executable commands from native popup targets before adoption', () => {
  installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://attacker.example/')
  const commandUrl =
    'radius://chat/#start-chat-123?prompt=run+a+command&provider=codex-bridge&model=codex-bridge%2Fgpt-5.5&permissionMode=bypass'
  const nativeTarget = window.webContents.create({ url: commandUrl })
  let openedUrl: string | null = null
  manager.setPopupOpenHandler(({ url }) => {
    openedUrl = url
  })
  const event = new Event('new-window') as Event & {
    url?: string
    disposition?: string
    targetWebContentsId?: number
  }
  event.url = commandUrl
  event.disposition = 'foreground-tab'
  event.targetWebContentsId = nativeTarget.id

  source.dispatchEvent(event)

  assert.equal(nativeTarget.url, 'radius://chat/')
  assert.equal(openedUrl, 'radius://chat/')
  assert.equal(manager.list()[1], nativeTarget)
})

test('TabManager routes native new-window targets to a browser window', async () => {
  const { pagePopupRequests } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  const nativeTarget = window.webContents.create({ url: 'https://window.example/' })
  const event = new Event('new-window') as Event & {
    url?: string
    disposition?: string
    targetWebContentsId?: number
  }
  event.url = 'https://window.example/'
  event.disposition = 'new-window'
  event.targetWebContentsId = nativeTarget.id
  source.dispatchEvent(event)
  await Promise.resolve()

  assert.equal(manager.size(), 1)
  assert.deepEqual(pagePopupRequests, [{
    presentation: 'browser-window',
    webContentsId: nativeTarget.id,
    sourceTabId: source.id,
    url: 'https://window.example/',
    windowFeatures: undefined,
  }])
})

test('TabManager does not create a replacement tab when native adoption fails', () => {
  const { created } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  const event = new Event('new-window') as Event & {
    url?: string
    disposition?: string
    targetWebContentsId?: number
  }
  event.url = 'https://missing.example/'
  event.disposition = 'foreground-tab'
  event.targetWebContentsId = 9999
  source.dispatchEvent(event)

  assert.equal(manager.size(), 1)
  assert.equal(created.length, 1)
})

test('TabManager ignores malformed popup events without a URL', () => {
  installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  source.dispatchEvent(new Event('new-window'))
  assert.equal(manager.size(), 1)
})

test('TabManager confirms and opens PWA app-window handoff prompts', async (t) => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelectorAll: () => [] } })
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const { pwaRequests } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  let response: unknown = null

  const event = new Event('prompt-request') as Event & {
    kind?: string
    payload?: unknown
    respond?: (value: unknown) => Promise<void>
  }
  event.kind = 'nav-pwa-launch'
  event.payload = {
    appId: 'app-1',
    backgroundColor: '#f8fafd',
    manifestId: 'https://app.example/manifest',
    name: 'Test App',
    scope: 'https://app.example/',
    themeColor: '#3367d6',
    url: 'https://app.example/page',
  }
  event.respond = async (value) => {
    response = value
  }
  source.dispatchEvent(event)
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.deepEqual(response, { openIn: 'pwa' })
  assert.deepEqual(pwaRequests.map((entry) => entry.action), ['confirm', 'open'])
  assert.equal(pwaRequests[0].request.backgroundColor, '#f8fafd')
  assert.equal(pwaRequests[0].request.name, 'Test App')
  assert.equal(pwaRequests[1].request.themeColor, '#3367d6')
  assert.equal(pwaRequests[1].request.url, 'https://app.example/page')
})

test('TabManager routes file-open prompts through the native file dialog bridge', async () => {
  const { fileDialogRequests } = installFakeWebContentsNamespace({
    fileDialogResponse: {
      action: 'select-paths',
      paths: ['/tmp/photo.png', '/tmp/video.mov'],
    },
  })
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://x.com/')
  let response: unknown = null

  const event = new Event('prompt-request') as Event & {
    kind?: string
    origin?: string
    payload?: unknown
    respond?: (value: unknown) => Promise<void>
  }
  event.kind = 'files-open'
  event.origin = 'https://x.com'
  event.payload = {
    accept: ['image/*', 'video/*'],
    browserSurface: {
      type: 'file-open-dialog',
      permissionKind: 'file-open',
    },
    mode: 'open-multiple',
    multiple: true,
    title: 'Attach media',
  }
  event.respond = async (value) => {
    response = value
  }
  source.dispatchEvent(event)
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.deepEqual(fileDialogRequests, [{
    kind: 'open',
    origin: 'https://x.com',
    browserSurface: {
      type: 'file-open-dialog',
      permissionKind: 'file-open',
    },
    accept: ['image/*', 'video/*'],
    defaultFileName: undefined,
    mode: 'open-multiple',
    multiple: true,
    title: 'Attach media',
  }])
  assert.deepEqual(response, { paths: ['/tmp/photo.png', '/tmp/video.mov'] })
})

test('TabManager maps cancelled file-open prompts back to FileSelectionCanceled', async () => {
  installFakeWebContentsNamespace({
    fileDialogResponse: { action: 'cancel' },
  })
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://x.com/')
  let response: unknown = null

  const event = new Event('prompt-request') as Event & {
    kind?: string
    origin?: string
    payload?: unknown
    respond?: (value: unknown) => Promise<void>
  }
  event.kind = 'files-open'
  event.origin = 'https://x.com'
  event.payload = { mode: 'open', multiple: false }
  event.respond = async (value) => {
    response = value
  }
  source.dispatchEvent(event)
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.deepEqual(response, { cancelled: true })
})

test('TabManager confirms page beforeinstallprompt install prompts', async () => {
  const { pwaRequests } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://app.example/start') as unknown as FakeWebContents
  source.pwaFindLaunchTarget = async () => ({
    appId: 'app-1',
    backgroundColor: '#f8fafd',
    manifestId: 'https://app.example/manifest',
    name: 'Test App',
    scope: 'https://app.example/',
    startUrl: 'https://app.example/start',
    themeColor: '#3367d6',
  })
  let response: unknown = null

  const event = new Event('prompt-request') as Event & {
    kind?: string
    payload?: unknown
    respond?: (value: unknown) => Promise<void>
  }
  event.kind = 'pwa-install'
  event.payload = {
    manifest: {
      manifestId: 'https://app.example/manifest',
      name: 'Test App',
      scope: 'https://app.example/',
      startUrl: 'https://app.example/start',
    },
  }
  event.respond = async (value) => {
    response = value
  }
  source.dispatchEvent(event)
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.deepEqual(response, { install: true })
  assert.deepEqual(pwaRequests.map((entry) => entry.action), ['confirm-install', 'open'])
  assert.equal(pwaRequests[0].request.name, 'Test App')
  assert.equal(pwaRequests[1].request.appId, 'app-1')
  assert.equal(pwaRequests[1].request.url, 'https://app.example/start')
})
