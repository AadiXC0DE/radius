import type { WebContents } from 'electron'

import { withTimeout } from '../operations/browser-harness-utils.ts'

export type AgentPageKind = 'owned' | 'borrowed'
export type AgentPagePresentation = 'projected' | 'headless'
export type AgentPageState = 'creating' | 'ready' | 'destroyed'

/**
 * The slice of `BrowserPageSession` the page layer depends on. Structural so
 * tests can drive the navigation/emulation contract with a fake CDP session.
 */
export type AgentPageCdp = {
  sendJson(method: string, params?: Record<string, unknown>): Promise<unknown>
  waitForLoadState(state?: 'load' | 'domcontentloaded', timeoutMs?: number): Promise<void>
  detach(): Promise<void>
}

/**
 * Layout size forced onto non-visible agent pages. A page that is not the
 * active visible tab has no laid-out render widget, so without this
 * `Page.getLayoutMetrics` reports `viewport {0,0}` and screenshots have no
 * surface to capture. Forcing device metrics gives the page a real viewport
 * (the same technique headless Chrome uses).
 */
export const AGENT_PAGE_VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 1 }

const DEFAULT_NAVIGATE_TIMEOUT_MS = 30_000

/**
 * True for the `ERR_ABORTED (-3)` rejection Electron raises when a fresh
 * navigation cancels a WebContents' still-in-flight prior load. The new
 * navigation actually proceeds, so this is a false failure — but only when the
 * aborted URL differs from the target. A genuine failure to load the target
 * URL must still surface.
 */
export function isSupersededNavigationAbort(error: unknown, targetUrl: string): boolean {
  if (!error || typeof error !== 'object') return false
  const typed = error as { errno?: number; code?: string; url?: string }
  if (typed.errno !== -3 && typed.code !== 'ERR_ABORTED') return false
  if (!typed.url) return true
  const normalize = (raw: string): string => {
    try {
      const parsed = new URL(raw)
      parsed.hash = ''
      return `${parsed.origin}${parsed.pathname}${parsed.search}`
    } catch {
      return raw
    }
  }
  return normalize(typed.url) !== normalize(targetUrl)
}

export type AgentPagePresenter = {
  /** Adopt the page into the visible tab strip. False = degraded (page stays headless). */
  project(page: AgentPage): Promise<boolean>
  /** Remove the page's tab-strip projection, keeping the WebContents alive. */
  conceal(page: AgentPage): Promise<void>
}

export type AgentPageOptions = {
  wc: WebContents
  kind: AgentPageKind
  presentation: AgentPagePresentation
  cdp: AgentPageCdp
  /** Wired by the page factory for owned pages; absent for borrowed pages. */
  presenter?: AgentPagePresenter
  /** True once the page has a renderer-side tab + ownership record (adopted or claimed). */
  rendererManaged?: boolean
}

/**
 * One controllable browser page: a WebContents plus its CDP session, with an
 * explicit lifecycle. `goto` is the ONLY navigation implementation in the
 * harness — both chat modes and the `tab.navigate` user-runtime facade route
 * through it, so navigation error semantics cannot fork per entry point.
 */
export class AgentPage {
  readonly wc: WebContents
  readonly kind: AgentPageKind
  readonly cdp: AgentPageCdp
  presentation: AgentPagePresentation
  rendererManaged: boolean
  /**
   * Renderer tab-strip identity for renderer-managed pages. Release/focus
   * commands address the tab UI by these ids; the WebContents id alone is not
   * guaranteed to match the renderer's tab handle id.
   */
  rendererTab: { tabId: string; browserTabId: string } | null = null

  private stateValue: AgentPageState
  private readonly presenter: AgentPagePresenter | null
  private readonly destroyedListeners = new Set<() => void>()
  private emulationApplied = false

  constructor(options: AgentPageOptions) {
    this.wc = options.wc
    this.kind = options.kind
    this.cdp = options.cdp
    this.presentation = options.presentation
    this.presenter = options.presenter ?? null
    this.rendererManaged = options.rendererManaged ?? false
    this.stateValue = 'creating'
    this.wc.once('destroyed', () => this.markDestroyed())
  }

  get state(): AgentPageState {
    if (this.stateValue !== 'destroyed' && this.wc.isDestroyed()) this.markDestroyed()
    return this.stateValue
  }

  get targetId(): string {
    return `wc:${this.wc.id}`
  }

  get url(): string {
    try {
      return this.wc.getURL()
    } catch {
      return ''
    }
  }

  get title(): string {
    try {
      return this.wc.getTitle()
    } catch {
      return ''
    }
  }

  isLive(): boolean {
    return this.state === 'ready'
  }

  markReady(): void {
    if (this.stateValue === 'creating') this.stateValue = 'ready'
  }

  /**
   * Navigates this page, tolerating ONLY the spurious ERR_ABORTED raised when
   * this navigation supersedes a prior in-flight load — in which case it waits
   * for the real load to settle and RETHROWS that wait's timeout. Genuine
   * failures (ERR_NAME_NOT_RESOLVED, ERR_CONNECTION_REFUSED, a -3 naming the
   * target URL itself, timeouts) always throw to the caller.
   */
  async goto(url: string, opts: { timeoutMs?: number; label?: string } = {}): Promise<void> {
    if (this.state === 'destroyed') {
      throw new Error(`${opts.label ?? 'navigate'} target page has been destroyed.`)
    }
    const timeoutMs = opts.timeoutMs ?? DEFAULT_NAVIGATE_TIMEOUT_MS
    const label = opts.label ?? 'navigate'
    try {
      await withTimeout(this.wc.loadURL(url), timeoutMs, label)
    } catch (error) {
      if (!isSupersededNavigationAbort(error, url)) throw error
      await this.cdp.waitForLoadState('load', timeoutMs)
    }
  }

  /**
   * Background-page survival kit for non-visible pages: disable renderer
   * throttling, force a real layout viewport, and emulate focus. Best-effort —
   * a failure here must not break navigation — and idempotent.
   */
  async applyBackgroundEmulation(): Promise<void> {
    if (this.state === 'destroyed') return
    try {
      this.wc.setBackgroundThrottling(false)
    } catch {
      // Throttling control is an enhancement, not a precondition.
    }
    try {
      await this.cdp.sendJson('Emulation.setDeviceMetricsOverride', {
        width: AGENT_PAGE_VIEWPORT.width,
        height: AGENT_PAGE_VIEWPORT.height,
        deviceScaleFactor: AGENT_PAGE_VIEWPORT.deviceScaleFactor,
        mobile: false,
      })
      await this.cdp.sendJson('Emulation.setFocusEmulationEnabled', { enabled: true })
      this.emulationApplied = true
    } catch {
      // Offscreen emulation is an enhancement, not a precondition.
    }
  }

  /**
   * Clears the offscreen emulation when the page becomes the active visible
   * tab, so the user sees real layout instead of a 1440x900 override.
   */
  async clearBackgroundEmulation(): Promise<void> {
    if (this.state === 'destroyed' || !this.emulationApplied) return
    try {
      await this.cdp.sendJson('Emulation.clearDeviceMetricsOverride', {})
      await this.cdp.sendJson('Emulation.setFocusEmulationEnabled', { enabled: false })
      this.emulationApplied = false
    } catch {
      // Best-effort, mirrors apply.
    }
  }

  hasBackgroundEmulation(): boolean {
    return this.emulationApplied
  }

  /** headless → projected. No-ops when already projected or no presenter is wired. */
  async promote(): Promise<void> {
    if (this.presentation === 'projected' || this.state === 'destroyed') return
    if (!this.presenter) return
    const projected = await this.presenter.project(this)
    if (projected) this.presentation = 'projected'
  }

  /** projected → headless. The WebContents stays alive. */
  async demote(): Promise<void> {
    if (this.presentation === 'headless' || this.state === 'destroyed') return
    if (!this.presenter) return
    await this.presenter.conceal(this)
    this.presentation = 'headless'
  }

  onDestroyed(listener: () => void): () => void {
    if (this.state === 'destroyed') {
      listener()
      return () => undefined
    }
    this.destroyedListeners.add(listener)
    return () => this.destroyedListeners.delete(listener)
  }

  /** Detach CDP without touching the page — used at app quit. */
  async detachCdp(): Promise<void> {
    await this.cdp.detach().catch(() => undefined)
  }

  private markDestroyed(): void {
    if (this.stateValue === 'destroyed') return
    this.stateValue = 'destroyed'
    for (const listener of [...this.destroyedListeners]) {
      this.destroyedListeners.delete(listener)
      try {
        listener()
      } catch {
        // Listener failures must not break destruction handling.
      }
    }
  }
}
