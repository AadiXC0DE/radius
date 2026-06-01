import assert from 'node:assert/strict'
import test from 'node:test'
import { TabManager } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

class FakeWebContents extends EventTarget {
  readonly id: number
  readonly url: string
  isDestroyed = false
  pwaFindLaunchTarget?: (url: string) => Promise<any>

  constructor(id: number, url: string) {
    super()
    this.id = id
    this.url = url
  }

  observeState(): () => void {
    return () => {}
  }

  destroy(): void {
    this.isDestroyed = true
    this.dispatchEvent(new Event('destroyed'))
  }
}

function installFakeWebContentsNamespace() {
  let nextId = 1
  const created: FakeWebContents[] = []
  const pwaRequests: Array<{ action: string; request: any }> = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: {
        async confirmInstallPwa(request: any) {
          pwaRequests.push({ action: 'confirm-install', request })
          return { install: true, openAfterInstall: true }
        },
        async confirmOpenPwaAppWindow(request: any) {
          pwaRequests.push({ action: 'confirm', request })
          return { openIn: 'pwa' }
        },
        async openPwaAppWindow(request: any) {
          pwaRequests.push({ action: 'open', request })
          return { opened: true, windowId: 123 }
        },
      },
      webContents: {
        create(options: { url?: string }) {
          const wc = new FakeWebContents(nextId++, options.url || 'about:blank')
          created.push(wc)
          return wc
        },
      },
    },
  })
  return { created, pwaRequests }
}

test('TabManager opens handle-backed popup events as tabs', () => {
  const { created } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  let popup: { id: number; url: string; disposition: string } | null = null
  manager.setPopupOpenHandler(({ webContents, url, disposition }) => {
    popup = { id: webContents.id, url, disposition }
  })

  const event = new Event('new-window') as Event & {
    url?: string
    disposition?: string
  }
  event.url = 'https://popup.example/'
  event.disposition = 'foreground-tab'
  source.dispatchEvent(event)

  assert.equal(manager.size(), 2)
  assert.equal(created.length, 2)
  assert.equal(created[1].url, 'https://popup.example/')
  assert.deepEqual(popup, {
    id: created[1].id,
    url: 'https://popup.example/',
    disposition: 'foreground-tab',
  })
})

test('TabManager ignores malformed popup events without a URL', () => {
  installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://source.example/')
  source.dispatchEvent(new Event('new-window'))
  assert.equal(manager.size(), 1)
})

test('TabManager confirms and opens PWA app-window handoff prompts', async () => {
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

test('TabManager confirms page beforeinstallprompt install prompts', async () => {
  const { pwaRequests } = installFakeWebContentsNamespace()
  const manager = new TabManager({ defaultUrl: 'about:blank' })
  const source = manager.open('https://app.example/start')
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
