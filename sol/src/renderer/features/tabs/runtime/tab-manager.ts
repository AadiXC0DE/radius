import type { BrowserShellBrowserSurface } from '../../../../shared/browser-surfaces/contracts.ts'
import {
  resolveInternalPageAlias,
  resolveNewtabLoadTarget,
} from '../../../../shared/internal-pages/urls.ts'
import {
  resolveSolWebUiBranding,
  type SolWebUiBrandingOptions,
} from '../../../shared/browser-branding.ts'

export type WebContentsHandle = ElectronWebContents

export interface WebContentsObservedState extends ElectronWebContentsObservedState {
  readonly favicons?: readonly unknown[]
  readonly favicon?: unknown
  readonly browserTabId?: number
  readonly openerTabId?: number
  readonly browserWindowId?: number
  readonly pinned?: boolean
  readonly highlighted?: boolean
  readonly groupId?: number
  readonly frozen?: boolean
  readonly discarded?: boolean
  readonly needsAttention?: boolean
  readonly autoDiscardable?: boolean
  readonly audible?: boolean
  readonly muted?: boolean
  readonly mediaCapture?: unknown
}

export interface TabManagerSnapshot {
  readonly tabs: readonly WebContentsHandle[]
  readonly observedStates: ReadonlyMap<WebContentsHandle, WebContentsObservedState>
}

type PasswordPromptCapableWebContents = WebContentsHandle & {
  passwords?: {
    setSavePromptEnabled?: (enabled: boolean) => Promise<void>
  }
}

type InstalledWebAppRecord = {
  appId: string
  backgroundColor?: string
  manifestId?: string
  name?: string
  scope?: string
  startUrl?: string
  themeColor?: string
}

type PwaCapableWebContents = WebContentsHandle & {
  pwa?: {
    findLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
    getInstalled?: () => Promise<InstalledWebAppRecord[]>
  }
  pwaFindLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
}

type ScriptCapableWebContents = WebContentsHandle & {
  executeJavaScript?: (code: string) => Promise<unknown>
}

let browserDisplayNamePromise: Promise<string> | null = null
const extensionPageFaviconCache = new Map<string, string | null>()

function getWebContentsNamespace(): ElectronWebContentsNamespace {
  if (typeof window === 'undefined' || !window.webContents) {
    throw new Error(
      '[tab-manager] window.webContents is not available; Electron renderer init must run first.',
    )
  }
  return window.webContents
}

export interface TabManagerOptions {
  partition?: string
  defaultUrl?: string
  allowChromeHistory?: boolean
  allowChromeSettings?: boolean
  allowChromeWebUI?: boolean
  onChange?: (tabs: readonly WebContentsHandle[]) => void
  browserName?: string
  browserLogo?: string
}

type Listener = () => void
type TabListener = (tab: WebContentsHandle) => void
type PopupOpenHandler = (event: {
  source: WebContentsHandle
  webContents: WebContentsHandle
  url: string
  disposition: string
}) => void

type PromptRequestEvent = Event & {
  id?: string
  kind?: string
  payload?: unknown
  respond?: (response: unknown) => Promise<void> | void
}

interface PerTabSubscription {
  cleanups: Array<() => void>
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length &&
      left.every((item, index) => valuesEqual(item, right[index]))
  }
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    Object.getPrototypeOf(left) === Object.prototype &&
    Object.getPrototypeOf(right) === Object.prototype
  ) {
    const leftRecord = left as Record<string, unknown>
    const rightRecord = right as Record<string, unknown>
    const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)])
    for (const key of keys) {
      if (!valuesEqual(leftRecord[key], rightRecord[key])) return false
    }
    return true
  }
  return false
}

function observedStatesEqual(
  left: WebContentsObservedState | undefined,
  right: WebContentsObservedState | undefined,
): boolean {
  if (left === right) return true
  const leftState = left ?? {}
  const rightState = right ?? {}
  const keys = new Set([...Object.keys(leftState), ...Object.keys(rightState)])
  for (const key of keys) {
    const typedKey = key as keyof WebContentsObservedState
    if (!valuesEqual(leftState[typedKey], rightState[typedKey])) return false
  }
  return true
}

function getEventFavicons(event: Event): readonly string[] | undefined {
  const directFavicons = (event as Event & { favicons?: unknown }).favicons
  const detailFavicons = (event as CustomEvent<{ favicons?: unknown }>).detail?.favicons
  const favicons = directFavicons ?? detailFavicons
  if (!Array.isArray(favicons)) return undefined
  const normalized = favicons.filter(
    (favicon): favicon is string => typeof favicon === 'string' && favicon.length > 0,
  )
  return normalized.length > 0 ? normalized : undefined
}

function stringFromPayload(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key]
  return typeof value === 'string' && value ? value : undefined
}

function stringArrayFromPayload(
  payload: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = payload[key]
  if (!Array.isArray(value)) return undefined
  const strings = value
    .map((item) => typeof item === 'string' ? item : '')
    .filter(Boolean)
  return strings.length > 0 ? strings : undefined
}

function browserSurfaceFromPayload(
  payload: Record<string, unknown>,
): BrowserShellBrowserSurface | undefined {
  const value = payload.browserSurface
  return value && typeof value === 'object'
    ? value as BrowserShellBrowserSurface
    : undefined
}

function normalizeFavicons(
  favicons: readonly unknown[] | undefined,
  fallback: unknown,
): string[] {
  if (Array.isArray(favicons)) {
    return favicons
      .filter((favicon): favicon is string => typeof favicon === 'string' && favicon.length > 0)
  }
  return typeof fallback === 'string' && fallback.length > 0 ? [fallback] : []
}

function isChromeWebStoreUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.hostname === 'chromewebstore.google.com'
  } catch {
    return false
  }
}

function extensionIdFromChromeExtensionUrl(url: string | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'chrome-extension:' && parsed.hostname
      ? parsed.hostname
      : null
  } catch {
    return null
  }
}

async function resolveExtensionPageFavicon(extensionId: string): Promise<string | undefined> {
  const cached = extensionPageFaviconCache.get(extensionId)
  if (cached !== undefined) return cached || undefined

  try {
    const response = await window.browserShell.extensionActions.list({})
    const action = response?.actions?.find((candidate) =>
      candidate.extensionId === extensionId &&
      typeof candidate.iconUrl === 'string' &&
      candidate.iconUrl.length > 0
    )
    const iconUrl = action?.iconUrl || null
    extensionPageFaviconCache.set(extensionId, iconUrl)
    if (iconUrl) {
      const iconUrls = window.__browserShellExtensionActionIconUrls ?? new Map<string, string>()
      iconUrls.set(extensionId, iconUrl)
      window.__browserShellExtensionActionIconUrls = iconUrls
    }
    return iconUrl || undefined
  } catch {
    extensionPageFaviconCache.set(extensionId, null)
    return undefined
  }
}

function getBrowserDisplayName(): Promise<string> {
  if (!browserDisplayNamePromise) {
    browserDisplayNamePromise = window.browserShell
      .getExtensionBrowserDisplayName()
      .then((response) => {
        const browserName = String(response?.browserName || '').trim()
        return browserName || 'Sol'
      })
      .catch(() => 'Sol')
  }
  return browserDisplayNamePromise
}

function buildChromeWebStoreBrandingScript(browserName: string): string {
  const encodedBrowserName = JSON.stringify(browserName)
  return `(() => {
    const browserName = ${encodedBrowserName};
    const addLabel = 'Add to ' + browserName;
    const removeLabel = 'Remove from ' + browserName;
    const switchNotice = 'Switch to Chrome to install extensions and themes';
    const replacementPairs = [
      [/\\bAdd to Chrome\\b/g, addLabel],
      [/\\bRemove from Chrome\\b/g, removeLabel],
      [/\\bInstall Chrome\\b/g, ''],
    ];

    function replaceChromeText(value) {
      if (typeof value !== 'string' || value.indexOf('Chrome') === -1) {
        return value;
      }
      return replacementPairs.reduce(
        (next, pair) => next.replace(pair[0], pair[1]),
        value,
      );
    }

    function hideSwitchNotice(root) {
      const elements = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (const element of elements) {
        const text = (element.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!text.includes(switchNotice)) continue;

        let target = element;
        let parent = element.parentElement;
        while (parent) {
          const parentText = (parent.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!parentText.includes(switchNotice) || parentText.length > 240) break;
          target = parent;
          parent = parent.parentElement;
        }
        target.style.display = 'none';
        target.setAttribute('aria-hidden', 'true');
      }
    }

    function rewriteNode(root) {
      hideSwitchNotice(root);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      for (const node of textNodes) {
        const next = replaceChromeText(node.nodeValue);
        if (next !== node.nodeValue) node.nodeValue = next;
      }
      const elements = root.querySelectorAll ? root.querySelectorAll('[aria-label], [title]') : [];
      for (const element of elements) {
        for (const attribute of ['aria-label', 'title']) {
          const value = element.getAttribute(attribute);
          const next = replaceChromeText(value);
          if (next !== value) element.setAttribute(attribute, next);
        }
      }
    }

    const state = window.__browserShellChromeWebStoreBranding || {};
    state.browserName = browserName;
    if (!state.observer) {
      let queued = false;
      state.schedule = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          rewriteNode(document.body || document.documentElement);
        });
      };
      state.observer = new MutationObserver(state.schedule);
      state.observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      window.__browserShellChromeWebStoreBranding = state;
    }
    rewriteNode(document.body || document.documentElement);
  })();`
}

async function applyChromeWebStoreBranding(wc: WebContentsHandle): Promise<void> {
  const scriptCapable = wc as ScriptCapableWebContents
  if (typeof scriptCapable.executeJavaScript !== 'function') return
  if (!isChromeWebStoreUrl(wc.url)) return

  const browserName = await getBrowserDisplayName()
  await scriptCapable.executeJavaScript(buildChromeWebStoreBrandingScript(browserName))
}

function appWindowRequest(app: InstalledWebAppRecord, fallbackUrl: string) {
  return {
    appId: app.appId,
    backgroundColor: app.backgroundColor,
    manifestId: app.manifestId,
    name: app.name,
    scope: app.scope,
    themeColor: app.themeColor,
    url: app.startUrl || fallbackUrl,
  }
}

async function findPwaLaunchTarget(
  wc: WebContentsHandle,
  url: string,
): Promise<InstalledWebAppRecord | null> {
  const pwa = wc as PwaCapableWebContents
  if (pwa.pwaFindLaunchTarget) {
    return await pwa.pwaFindLaunchTarget(url)
  }
  if (pwa.pwa?.findLaunchTarget) {
    return await pwa.pwa.findLaunchTarget(url)
  }
  return null
}

export class TabManager {
  readonly partition?: string
  readonly allowChromeHistory: boolean
  readonly allowChromeSettings: boolean
  readonly allowChromeWebUI: boolean
  readonly browserName: string
  readonly browserLogo: string
  private readonly defaultUrl: string
  private tabs: WebContentsHandle[] = []
  private subs = new Map<WebContentsHandle, PerTabSubscription>()
  private observedStates = new Map<WebContentsHandle, WebContentsObservedState>()
  private listeners = new Set<Listener>()
  private tabAddedListeners = new Set<TabListener>()
  private tabRemovedListeners = new Set<TabListener>()
  private popupOpenHandler: PopupOpenHandler | null = null
  private onChangeOpt?: (tabs: readonly WebContentsHandle[]) => void
  private emitScheduled = false
  private snapshot: TabManagerSnapshot = {
    tabs: [],
    observedStates: new Map(),
  }

  constructor(options: TabManagerOptions = {}) {
    this.partition = options.partition
    this.allowChromeHistory = options.allowChromeHistory !== false
    this.allowChromeSettings = options.allowChromeSettings !== false
    this.allowChromeWebUI = options.allowChromeWebUI !== false
    const branding: Required<SolWebUiBrandingOptions> = resolveSolWebUiBranding(options)
    this.browserName = branding.browserName
    this.browserLogo = branding.browserLogo
    this.defaultUrl = resolveInternalPageAlias(options.defaultUrl ?? 'about:blank')
    this.onChangeOpt = options.onChange
  }

  private resolveLoadTarget(url: string): string {
    return resolveNewtabLoadTarget(url, this.defaultUrl)
  }

  open(url?: string): WebContentsHandle {
    const targetUrl = this.resolveLoadTarget(url ?? this.defaultUrl)
    const handle = getWebContentsNamespace().create({
      url: targetUrl,
      partition: this.partition,
      allowPopups: true,
      allowChromeHistory: this.allowChromeHistory,
      allowChromeSettings: this.allowChromeSettings,
      allowChromeWebUI: this.allowChromeWebUI,
      browserName: this.browserName,
      browserLogo: this.browserLogo,
      preload: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
    })
    this.attach(handle)
    return handle
  }

  close(wc: WebContentsHandle): void {
    if (!this.detach(wc)) return
    if (!wc.isDestroyed) {
      wc.destroy()
    }
  }

  removeWithoutDestroy(wc: WebContentsHandle): WebContentsHandle | null {
    if (!this.detach(wc)) return null
    return wc
  }

  adopt(wc: WebContentsHandle): void {
    if (this.subs.has(wc)) return
    this.attach(wc)
  }

  move(wc: WebContentsHandle, to: number): void {
    const from = this.tabs.indexOf(wc)
    if (from < 0) return
    const target = Math.max(0, Math.min(this.tabs.length - 1, Math.floor(to)))
    if (target === from) return
    if (typeof wc.moveToIndex === 'function' && !wc.moveToIndex(target)) {
      return
    }
    this.tabs.splice(from, 1)
    this.tabs.splice(target, 0, wc)
    this.emit()
  }

  reorderLocal(orderedHandles: readonly WebContentsHandle[]): void {
    const orderedSet = new Set(orderedHandles)
    const next = [
      ...orderedHandles.filter((handle) => this.subs.has(handle)),
      ...this.tabs.filter((handle) => !orderedSet.has(handle)),
    ]
    if (
      next.length === this.tabs.length &&
      next.every((handle, index) => handle === this.tabs[index])
    ) {
      return
    }
    this.tabs = next
    this.emit()
  }

  list(): readonly WebContentsHandle[] {
    return this.tabs
  }

  size(): number {
    return this.tabs.length
  }

  has(wc: WebContentsHandle): boolean {
    return this.subs.has(wc)
  }

  indexOf(wc: WebContentsHandle): number {
    return this.tabs.indexOf(wc)
  }

  observedState(wc: WebContentsHandle): WebContentsObservedState | undefined {
    return this.observedStates.get(wc)
  }

  getSnapshot = (): TabManagerSnapshot => {
    return this.snapshot
  }

  updateObservedState(wc: WebContentsHandle, state: WebContentsObservedState): void {
    if (!this.subs.has(wc)) return
    if (this.updateObservedStateInternal(wc, state)) {
      this.emit()
    }
  }

  private updateObservedStateInternal(wc: WebContentsHandle, state: WebContentsObservedState): boolean {
    const current = this.observedStates.get(wc)
    const next = { ...current }
    if (state.favicons !== undefined) next.favicons = state.favicons
    if (state.favicon !== undefined) next.favicon = state.favicon
    if (state.browserTabId !== undefined) next.browserTabId = state.browserTabId
    if (state.openerTabId !== undefined) next.openerTabId = state.openerTabId
    if (state.browserWindowId !== undefined) next.browserWindowId = state.browserWindowId
    if (state.pinned !== undefined) next.pinned = state.pinned
    if (state.highlighted !== undefined) next.highlighted = state.highlighted
    if (state.groupId !== undefined) next.groupId = state.groupId
    if (state.frozen !== undefined) next.frozen = state.frozen
    if (state.discarded !== undefined) next.discarded = state.discarded
    if (state.needsAttention !== undefined) next.needsAttention = state.needsAttention
    if (state.autoDiscardable !== undefined) next.autoDiscardable = state.autoDiscardable
    if (state.audible !== undefined) next.audible = state.audible
    if (state.muted !== undefined) next.muted = state.muted
    if (state.mediaCapture !== undefined) next.mediaCapture = state.mediaCapture
    if (observedStatesEqual(current, next)) return false
    this.observedStates.set(wc, next)
    return true
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onTabAdded(listener: TabListener): () => void {
    this.tabAddedListeners.add(listener)
    return () => {
      this.tabAddedListeners.delete(listener)
    }
  }

  onTabRemoved(listener: TabListener): () => void {
    this.tabRemovedListeners.add(listener)
    return () => {
      this.tabRemovedListeners.delete(listener)
    }
  }

  setPopupOpenHandler(handler: PopupOpenHandler | null): void {
    this.popupOpenHandler = handler
  }

  private async refreshExtensionPageFavicon(wc: WebContentsHandle): Promise<void> {
    if (!this.subs.has(wc)) return
    const extensionId = extensionIdFromChromeExtensionUrl(wc.url)
    if (!extensionId) return

    const typed = wc as WebContentsHandle & {
      readonly favicons?: readonly unknown[]
      readonly favicon?: unknown
    }
    const currentFavicons = normalizeFavicons(
      this.observedStates.get(wc)?.favicons ?? typed.favicons,
      this.observedStates.get(wc)?.favicon ?? typed.favicon,
    )
    if (currentFavicons.length > 0) return

    const iconUrl = await resolveExtensionPageFavicon(extensionId)
    if (!iconUrl || !this.subs.has(wc)) return
    if (extensionIdFromChromeExtensionUrl(wc.url) !== extensionId) return

    const latestFavicons = normalizeFavicons(
      this.observedStates.get(wc)?.favicons ?? typed.favicons,
      this.observedStates.get(wc)?.favicon ?? typed.favicon,
    )
    if (latestFavicons.length > 0) return

    if (!this.updateObservedStateInternal(wc, {
      favicons: [iconUrl],
      favicon: iconUrl,
    })) {
      return
    }
    this.emit()
  }

  private attach(wc: WebContentsHandle): void {
    if (this.subs.has(wc)) return
    this.tabs.push(wc)

    const passwordCapable = wc as PasswordPromptCapableWebContents
    void passwordCapable.passwords?.setSavePromptEnabled?.(true).catch((error) => {
      console.warn('[tab-manager] failed to enable password save prompt', error)
    })

    const cleanups: Array<() => void> = []
    const emit = () => this.emitSoon()
    const refreshChromeWebStoreBranding = () => {
      void applyChromeWebStoreBranding(wc).catch((error) => {
        console.warn('[tab-manager] failed to apply Chrome Web Store branding', error)
      })
    }
    const refreshExtensionPageFavicon = () => {
      void this.refreshExtensionPageFavicon(wc).catch((error) => {
        console.warn('[tab-manager] failed to resolve extension page favicon', error)
      })
    }
    const onFaviconUpdated = (event: Event) => {
      const favicons = getEventFavicons(event)
      let changed = false
      if (favicons) {
        changed = this.updateObservedStateInternal(wc, {
          favicons,
          favicon: favicons[0],
        })
      }
      if (changed) this.emitSoon()
      if (!favicons) refreshExtensionPageFavicon()
    }
    const onDestroyed = () => {
      this.detach(wc)
    }
    const onNewWindow = (event: Event) => {
      const popupEvent = event as Event & {
        url?: unknown
        disposition?: unknown
        targetWebContentsId?: unknown
      }
      const url = typeof popupEvent.url === 'string' ? popupEvent.url : ''
      const targetUrl = url ? this.resolveLoadTarget(url) : ''
      const targetWebContentsId = Number(popupEvent.targetWebContentsId)
      const opened = Number.isInteger(targetWebContentsId) && targetWebContentsId > 0
        ? window.webContents?.fromId?.(targetWebContentsId, {
          adopt: true,
          index: this.tabs.length,
        }) ?? null
        : null
      if (opened && targetUrl && targetUrl !== url) {
        opened.loadURL?.(targetUrl)
      }
      const webContents = opened ?? (targetUrl ? this.open(targetUrl) : null)
      if (!webContents) return
      if (opened) {
        this.adopt(opened)
      }
      this.popupOpenHandler?.({
        source: wc,
        webContents,
        url: targetUrl || url,
        disposition: typeof popupEvent.disposition === 'string'
          ? popupEvent.disposition
          : 'other',
      })
    }
    const onPromptRequest = (event: Event) => {
      const prompt = event as PromptRequestEvent
      const payload = (prompt.payload && typeof prompt.payload === 'object')
        ? prompt.payload as Record<string, unknown>
        : {}
      if (prompt.kind === 'pwa-install') {
        const manifest = (payload.manifest && typeof payload.manifest === 'object')
          ? payload.manifest as Record<string, unknown>
          : {}
        const startUrl = stringFromPayload(manifest, 'startUrl') || wc.url || ''
        const browserSurface = browserSurfaceFromPayload(payload)
        void window.browserShell
          .confirmInstallPwa({
            browserSurface,
            manifestId: stringFromPayload(manifest, 'manifestId'),
            name: stringFromPayload(manifest, 'name'),
            scope: stringFromPayload(manifest, 'scope'),
            startUrl,
            url: startUrl,
          })
          .then(async (decision) => {
            if (!decision?.install) {
              await prompt.respond?.({ install: false })
              return
            }
            await prompt.respond?.({ install: true })
            if (!decision.openAfterInstall || !startUrl) return
            const installed = await findPwaLaunchTarget(wc, startUrl)
            if (installed) {
              await window.browserShell.openPwaAppWindow(
                appWindowRequest(installed, startUrl),
              )
            }
          })
          .catch((error) => {
            console.warn('[tab-manager] failed to handle PWA install prompt', error)
            void prompt.respond?.({ install: false })
          })
        return
      }
      if (prompt.kind === 'extension-install') {
        void window.browserShell
          .confirmInstallExtension({
            browserSurface: browserSurfaceFromPayload(payload),
            extensionId: stringFromPayload(payload, 'extensionId') || '',
            iconUrl: stringFromPayload(payload, 'iconUrl'),
            name: stringFromPayload(payload, 'name'),
            sourceOrigin: stringFromPayload(payload, 'sourceOrigin'),
            warnings: stringArrayFromPayload(payload, 'warnings'),
          })
          .then((decision) => {
            return prompt.respond?.({ install: decision?.install === true })
          })
          .catch((error) => {
            console.warn('[tab-manager] failed to handle extension install prompt', error)
            void prompt.respond?.({ install: false })
          })
        return
      }
      if (prompt.kind !== 'nav-pwa-launch') return
      const url = typeof payload.url === 'string' ? payload.url : ''
      if (!url) {
        void prompt.respond?.({ openIn: 'tab' })
        return
      }
      const request = {
        appId: typeof payload.appId === 'string' ? payload.appId : '',
        backgroundColor: typeof payload.backgroundColor === 'string' ? payload.backgroundColor : undefined,
        manifestId: typeof payload.manifestId === 'string' ? payload.manifestId : undefined,
        name: typeof payload.name === 'string' ? payload.name : undefined,
        scope: typeof payload.scope === 'string' ? payload.scope : undefined,
        themeColor: typeof payload.themeColor === 'string' ? payload.themeColor : undefined,
        url,
      }
      const confirmRequest = {
        ...request,
        browserSurface: browserSurfaceFromPayload(payload),
      }
      void window.browserShell
        .confirmOpenPwaAppWindow(confirmRequest)
        .then((decision) => {
          if (decision?.openIn !== 'pwa') {
            return { opened: false }
          }
          return window.browserShell.openPwaAppWindow(request)
        })
        .then((result) => {
          return prompt.respond?.({ openIn: result?.opened ? 'pwa' : 'tab' })
        })
        .catch((error) => {
          console.warn('[tab-manager] failed to open PWA app window', error)
          void prompt.respond?.({ openIn: 'tab' })
        })
    }

    wc.addEventListener('page-title-updated', emit)
    wc.addEventListener('page-title-updated', refreshExtensionPageFavicon)
    wc.addEventListener('page-favicon-updated', onFaviconUpdated)
    wc.addEventListener('did-navigate', emit)
    wc.addEventListener('did-navigate', refreshChromeWebStoreBranding)
    wc.addEventListener('did-navigate', refreshExtensionPageFavicon)
    wc.addEventListener('did-navigate-in-page', refreshChromeWebStoreBranding)
    wc.addEventListener('did-fail-load', emit)
    wc.addEventListener('loading-state-changed', emit)
    wc.addEventListener('loading-state-changed', refreshChromeWebStoreBranding)
    wc.addEventListener('loading-state-changed', refreshExtensionPageFavicon)
    wc.addEventListener('new-window', onNewWindow)
    wc.addEventListener('prompt-request', onPromptRequest)
    wc.addEventListener('destroyed', onDestroyed)
    refreshChromeWebStoreBranding()
    refreshExtensionPageFavicon()
    cleanups.push(
      () => wc.removeEventListener('page-title-updated', emit),
      () => wc.removeEventListener('page-title-updated', refreshExtensionPageFavicon),
      () => wc.removeEventListener('page-favicon-updated', onFaviconUpdated),
      () => wc.removeEventListener('did-navigate', emit),
      () => wc.removeEventListener('did-navigate', refreshChromeWebStoreBranding),
      () => wc.removeEventListener('did-navigate', refreshExtensionPageFavicon),
      () => wc.removeEventListener('did-navigate-in-page', refreshChromeWebStoreBranding),
      () => wc.removeEventListener('did-fail-load', emit),
      () => wc.removeEventListener('loading-state-changed', emit),
      () => wc.removeEventListener('loading-state-changed', refreshChromeWebStoreBranding),
      () => wc.removeEventListener('loading-state-changed', refreshExtensionPageFavicon),
      () => wc.removeEventListener('new-window', onNewWindow),
      () => wc.removeEventListener('prompt-request', onPromptRequest),
      () => wc.removeEventListener('destroyed', onDestroyed),
    )

    cleanups.push(
      wc.observeState((state) => {
        if (this.updateObservedStateInternal(wc, state)) {
          emit()
        }
      }),
    )

    this.subs.set(wc, { cleanups })
    for (const listener of this.tabAddedListeners) {
      try {
        listener(wc)
      } catch (error) {
        console.error('[tab-manager] tabAdded listener threw', error)
      }
    }
    this.emit()
  }

  private detach(wc: WebContentsHandle): boolean {
    const sub = this.subs.get(wc)
    if (!sub) return false

    for (const cleanup of sub.cleanups) {
      try {
        cleanup()
      } catch {
        // Best-effort cleanup.
      }
    }
    this.subs.delete(wc)
    this.observedStates.delete(wc)

    const index = this.tabs.indexOf(wc)
    if (index >= 0) this.tabs.splice(index, 1)

    for (const listener of this.tabRemovedListeners) {
      try {
        listener(wc)
      } catch (error) {
        console.error('[tab-manager] tabRemoved listener threw', error)
      }
    }
    this.emit()
    return true
  }

  private emit(): void {
    this.emitScheduled = false
    this.snapshot = {
      tabs: [...this.tabs],
      observedStates: new Map(this.observedStates),
    }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[tab-manager] subscribe listener threw', error)
      }
    }
    if (this.onChangeOpt) {
      try {
        this.onChangeOpt(this.tabs)
      } catch (error) {
        console.error('[tab-manager] onChange threw', error)
      }
    }
  }

  private emitSoon(): void {
    if (this.emitScheduled) return
    this.emitScheduled = true
    queueMicrotask(() => {
      if (!this.emitScheduled) return
      this.emit()
    })
  }
}
