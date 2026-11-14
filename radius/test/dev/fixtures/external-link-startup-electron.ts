import { app, BrowserWindow, screen, session } from 'electron'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { loadExternalLinkRouting } from './external-link-routing-harness.ts'
import { createProfileWindowManager } from '../../../src/main/features/profiles/window-manager/profile-window-manager.ts'
import { ExternalLinkWindowHistory } from '../../../src/main/features/default-browser/external-link-window-history.ts'
import { ExternalLinkDeliveryQueue } from '../../../src/main/features/default-browser/external-link-delivery-queue.ts'
import { configureProfileSpacePresentation, attachProfileSpacePresentation, activeProfileSpaceWindow,
  profileSpaceHost, profileSpaceIsClosing, presentProfileSpace } from '../../../src/main/features/profiles/window-manager/profile-space-presentation.ts'
import { waitForSpaceWindow } from '../../../src/main/features/profiles/window-manager/profile-spaces.ts'
import { ProfileSpacesController } from '../../../src/main/features/profiles/window-manager/profile-spaces-controller.ts'
import { handleDefaultBrowserOpenUrl, markDefaultBrowserUrlRoutingReady } from '../../../src/main/features/default-browser/default-browser.ts'
import { OPEN_URL_IN_TAB_EVENT } from '../../../src/shared/tabs/open-url-in-tab.ts'

const root = process.env.RADIUS_EXTERNAL_LINK_RUN_DIR!
const radius = process.env.RADIUS_EXTERNAL_LINK_ROOT!
const baseline = process.env.RADIUS_EXTERNAL_LINK_BASELINE === '1'
app.setPath('userData', join(root, 'profile'))
app.on('window-all-closed', () => {})
const report: Record<string, unknown> = { baseline, passed: false, globalInput: false }
const profiles = new Map(['personal', 'work'].map(id => [id, { id }]))
const spaces = new Map([
  ['personal', { id: 'personal', profileId: 'personal' }],
  ['work', { id: 'work', profileId: 'work' }],
  ['research', { id: 'research', profileId: 'work' }],
])
const windowSpaces = new Map<number, string>()
const manager = createProfileWindowManager(BrowserWindow)
const externalLinkWindowHistory = new ExternalLinkWindowHistory()
type NativeTab = { url: string; active: boolean; webContents?: Electron.WebContents }
const tabs = (window: BrowserWindow): NativeTab[] =>
  (window as BrowserWindow & { getBrowserTabs(): NativeTab[] }).getBrowserTabs()
let display: Electron.Display
let created = 0
let lastSpaceId = 'research'
const create = (spaceId: string) => {
  const profileId = spaces.get(spaceId)!.profileId
  const window = new BrowserWindow({ show: false, width: 1000, height: 650,
    x: display.bounds.x + 40, y: display.bounds.y + 40,
    webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false,
      preload: join(root, 'preload.cjs'), partition: `persist:host-${spaceId}` },
    browserTabSessionWindow: { version: 3, tabs: [], groups: [], activeTabId: null },
    browserTabSessionOptions: { partition: `persist:profile-${profileId}` },
  } as Electron.BrowserWindowConstructorOptions)
  const b = window.getBounds(), d = display.bounds
  assert(b.x >= d.x && b.y >= d.y && b.x + b.width <= d.x + d.width && b.y + b.height <= d.y + d.height)
  windowSpaces.set(window.id, spaceId)
  manager.registerWindow(profileId, window)
  externalLinkWindowHistory.observe(window)
  return window
}
const page = async (window: BrowserWindow) => {
  await window.loadURL('data:text/html,<title>External link startup fixture</title>')
  await window.webContents.executeJavaScript('startLinkReceiver()')
}
const source = baseline
  ? execFileSync('git', ['show', 'HEAD:radius/src/main/index.ts'], { cwd: radius, encoding: 'utf8' })
  : readFileSync(join(radius, 'src/main/index.ts'), 'utf8')
let selectBrowserSpace = async (from: BrowserWindow, spaceId: string) => {
  const to = BrowserWindow.getAllWindows().find(window => windowSpaces.get(window.id) === spaceId)!
  presentProfileSpace(from, to)
}
const routing = loadExternalLinkRouting({
  BrowserWindow, profileWindowManager: manager, externalLinkWindowHistory,
  externalLinkDeliveryQueue: new ExternalLinkDeliveryQueue(), speculativeSpaceWindows: new Set<number>(),
  profileRegistry: { getProfile: (id: string) => profiles.get(id), getDefaultProfileId: () => 'personal', markOpened: (id: string) => profiles.get(id) },
  spaceRegistry: { get: (id: string) => spaces.get(id), list: () => [...spaces.values()] },
  readLastActiveSpace: () => lastSpaceId, isPrivateBrowsingProfileId: () => false,
  ensureDefaultProfile: () => profiles.get('personal'),
  getWindowContext: () => ({ mode: 'browser' }),
  spaceForWindow: (window: BrowserWindow) => spaces.get(windowSpaces.get(window.id)!),
  profileSpaceHost, activeProfileSpaceWindow, profileSpaceIsClosing,
  browserImportWindowRestore: () => undefined, readTabSessionWindows: () => [],
  createAndRegisterManagedWindow: ({ profileId, spaceId }: { profileId: string; spaceId?: string }) => {
    created++
    const window = create(spaceId ?? profileId)
    void page(window).then(() => window.webContents.executeJavaScript('finishLinkReceiverStartup()'))
    return window
  },
  refreshApplicationMenu: () => {}, waitForSpaceWindow,
  waitForNativeBrowserShell: async () => {}, profileSpaces: { prepareCollection: async () => {} },
  selectBrowserSpace: (from: BrowserWindow, spaceId: string) => selectBrowserSpace(from, spaceId),
  showWindowRespectingActivationMode: (window: BrowserWindow) => window.showInactive(),
  OPEN_URL_IN_TAB_EVENT, console,
}, source)
const handlers = { openUrlInProfile: routing.openUrlInProfile,
  resolveProfileId: routing.resolveExternalLinkProfileId ?? routing.resolveProfileId }
const url = 'https://example.invalid/radius-cold-link'
// Same entry point as macOS open-url: accept the first click before app/window readiness.
handleDefaultBrowserOpenUrl(url, handlers)
async function wait(check: () => boolean, name: string) {
  for (let i = 0; i < 200; i++) { if (check()) return; await delay(25) }
  throw Error(`Timed out: ${name}`)
}
const timer = setTimeout(() => finish(Error('fixture deadline')), 25000)
function finish(error?: unknown) {
  clearTimeout(timer)
  if (error) report.error = String(error)
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
  writeFileSync(join(root, 'result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
  process.exit(error ? 1 : 0)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  display = screen.getAllDisplays().find(item => item.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))!
  assert(display)
  const observed = JSON.parse(execFileSync(process.env.RADIUS_DISPLAY_RUNNER!, ['--inspect-display', String(display.id)], { encoding: 'utf8' }))
  assert.deepEqual(display.bounds, observed.bounds)
  // Serve a real document without depending on external DNS or network state.
  for (const partition of ['persist:profile-personal', 'persist:profile-work',
    'persist:host-personal', 'persist:host-work', 'persist:host-research']) {
    session.fromPartition(partition).protocol.handle('https', request => {
      assert.equal(new URL(request.url).hostname, 'example.invalid')
      return new Response('<title>External link destination</title><p>Opened from the first link.</p>',
        { headers: { 'content-type': 'text/html' } })
    })
  }
  configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: waitForSpaceWindow, hide: window => window.hide(),
    show: window => window.showInactive(), selected: () => {}, rehost: () => {}, reportError: error => { throw error },
  })
  const host = create('research'), personal = create('personal'), prepared = create('work')
  attachProfileSpacePresentation(host, personal)
  attachProfileSpacePresentation(host, prepared)
  await Promise.all([host, personal, prepared].map(page))
  assert.equal(manager.getFocusedWindowProfileId(), null)
  markDefaultBrowserUrlRoutingReady(handlers)
  await delay(100)
  await Promise.all([host, personal, prepared].map(window => window.webContents.executeJavaScript('finishLinkReceiverStartup()')))
  const matches = () => BrowserWindow.getAllWindows().flatMap(window =>
    tabs(window).filter(tab => tab.url === url).map(() => window))
  await wait(() => matches().length > 0, 'first link opened')
  report.openedSpaces = matches().map(window => windowSpaces.get(window.id))
  report.createdWindows = created
  report.visibleWindows = BrowserWindow.getAllWindows().filter(window => window.isVisible()).length
  assert.deepEqual(report.openedSpaces, ['research'])
  assert.equal(created, 0)
  assert.equal(host.isVisible(), true)
  assert.equal(personal.isVisible(), false)
  assert.equal(prepared.isVisible(), false)
  await wait(() => tabs(host).some(tab =>
    tab.url === url && tab.webContents?.getTitle() === 'External link destination'), 'destination document loaded')
  assert.equal(tabs(host).find(tab => tab.url === url)?.active, true)
  report.destinationLoaded = true
  // Move the selected Space into a leased source and hide the physical host.
  presentProfileSpace(host, prepared)
  lastSpaceId = 'work'
  host.hide()
  await routing.openUrlInProfile('work', 'https://example.invalid/retained-link')
  await wait(() => tabs(prepared).some(tab => tab.url.endsWith('/retained-link')), 'retained link opened')
  assert.equal(host.isVisible(), true)
  assert.equal(prepared.isVisible(), false)
  assert.equal(BrowserWindow.getAllWindows().length, 3)
  report.retainedHostReused = true

  // Deliver focus events without activating the app over the user's desktop.
  // Both windows share a Space; registration order must not decide the target.
  const secondHost = create('work')
  await page(secondHost)
  await secondHost.webContents.executeJavaScript('finishLinkReceiverStartup()')
  host.emit('focus')
  secondHost.emit('focus')
  secondHost.hide()
  const mruUrl = 'https://example.invalid/most-recent-window'
  await routing.openUrlInProfile(handlers.resolveProfileId(), mruUrl)
  await wait(() => tabs(secondHost).some(tab => tab.url === mruUrl), 'last active window link')
  assert.equal(tabs(secondHost).find(tab => tab.url === mruUrl)?.active, true)
  assert.equal(tabs(prepared).some(tab => tab.url === mruUrl), false)
  assert.equal(secondHost.isVisible(), true)
  assert.equal(created, 0)
  report.lastActiveWindowReused = true
  secondHost.destroy()
  assert.equal(routing.lastActiveExternalLinkWindow(), prepared)
  report.closedWindowForgotten = true

  // Exercise the real latest-wins controller while a retained Space is not
  // ready. Two URL commands must not cancel each other before native delivery.
  let releaseReady!: () => void
  const ready = new Promise<void>(resolve => { releaseReady = resolve })
  let switchRequests = 0
  const controller = new ProfileSpacesController<BrowserWindow>({
    spaceId: window => windowSpaces.get(window.id) ?? null,
    hasSpace: spaceId => spaces.has(spaceId),
    create: spaceId => {
      assert.equal(spaceId, 'personal')
      return personal
    },
    ready: () => ready,
    present: async (from, to) => { presentProfileSpace(from, to) },
    selected: spaceId => { lastSpaceId = spaceId },
  })
  selectBrowserSpace = async (from, spaceId) => {
    switchRequests++
    await controller.switchTo(from, spaceId)
  }
  const concurrentUrls = [
    'https://example.invalid/overlap-first?source=settings#first',
    'https://example.invalid/overlap-second?source=settings#second',
  ]
  const deliveries = Promise.allSettled(concurrentUrls.map(link => routing.openUrlInProfile('personal', link)))
  await wait(() => switchRequests > 0, 'retained Space switch started')
  releaseReady()
  assert.deepEqual((await deliveries).map(result => result.status), ['fulfilled', 'fulfilled'])
  await wait(() => concurrentUrls.every(link => tabs(personal).some(tab =>
    tab.url === link && tab.webContents?.getTitle() === 'External link destination')), 'both overlapping destinations loaded')
  const opened = tabs(personal).filter(tab => concurrentUrls.includes(tab.url))
  assert.deepEqual(opened.map(tab => tab.url), concurrentUrls)
  assert.equal(opened[1].active, true)
  assert.equal(switchRequests, 1)
  assert.equal(host.isVisible(), true)
  assert.equal(personal.isVisible(), false)
  assert.equal(BrowserWindow.getAllWindows().length, 3)
  assert.equal(created, 0)
  report.overlappingLinksDeliveredOnce = true
  report.passed = true
}).then(() => finish(), finish)
