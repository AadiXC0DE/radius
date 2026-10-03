import type { Rectangle, WebContents } from 'electron'

import { CdpTransport } from './cdp-transport.ts'
import {
  boxFromModel,
  numberFrom,
  valueRecord,
  type CdpResult,
} from './cdp-utils.ts'
import { HelperWorld, type EvaluatePageFunctionOptions } from './helper-world.ts'
import { announceSyntheticKeyInput } from './synthetic-input-announcer.ts'
import { BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS } from '@shared/browser-harness/synthetic-input-contracts'
import {
  dispatchDoubleClick,
  dispatchDrag,
  dispatchKeypress,
  dispatchMouseClick,
  dispatchMouseButton,
  dispatchMouseMove,
  type MouseButtonEventInput,
  dispatchWheel,
  insertText,
} from './input-dispatch.ts'
import { scaleInputParams, type ViewportEmulationParams } from './viewport-emulation.ts'
import type {
  BrowserPageAxSnapshot,
  BrowserPageClickInput,
  BrowserPageDragInput,
  BrowserPageInputModifiers,
  BrowserPageInspectOptions,
  BrowserPageKeypressInput,
  BrowserPageLocatorDescriptor,
  BrowserPageMouseButton,
  BrowserPagePoint,
  BrowserPageScreenshotOptions,
  BrowserPageScreenshotResult,
  BrowserPageScrollInput,
  BrowserPageViewport,
} from './types.ts'

/** How long check()/uncheck() waits for the control's state to flip after the click. */
const CHECK_STATE_SETTLE_MS = 500
const CHECK_STATE_POLL_MS = 50
/** How long a frame action waits for an out-of-process frame's session to register after attach. */
const OOPIF_ATTACH_WAIT_MS = 3_000
/** Frame-scoped misses on a still-loading / not-yet-attached frame are retried within this budget. */
const FRAME_SETTLE_DEFAULT_MS = 5_000
const FRAME_SETTLE_POLL_MS = 150

/**
 * Every device-metrics override this session sends keeps the native view at
 * its real size. Chromium's browser-side handler otherwise resizes the
 * RenderWidgetHostView to width×height (WebContentsImpl::SetDeviceEmulationSize),
 * and a borrowed tab's view sits beside the docked chat view: the letterbox
 * override made the chat transcript go blank, and the 1280×900 screenshot
 * override flashed the page across the whole window (dev, Sep 29 2026).
 * Blink still applies the layout viewport and scale; `captureBeyondViewport`
 * screenshots still render the full emulated layout. Callers may opt out.
 */
function withViewportOverrideDefaults(params: ViewportEmulationParams): ViewportEmulationParams {
  return { dontSetVisibleSize: true, ...params }
}

function isFrameScopedMiss(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false
  const record = result as { ok?: unknown; error?: unknown; matchCount?: unknown }
  if (record.ok !== false) return false
  const error = typeof record.error === 'string' ? record.error : ''
  return error.indexOf('element not found') === 0 || record.matchCount === 0
}

/**
 * Orchestrates the page-level API the rest of browser-harness depends on.
 * Composition rather than inheritance:
 *
 *   - `CdpTransport` owns the raw DevTools Protocol session lifecycle.
 *   - `HelperWorld` owns the RadiusBrowserHarness isolated-world bridge and
 *     `Runtime.evaluate` retries.
 *   - This class adds the page-domain methods (observe, locator actions,
 *     screenshots, native input dispatch, viewport).
 *
 * One instance is cached per WebContents id; see `getBrowserPageSession`.
 */
export class BrowserPageSession {
  private readonly transport: CdpTransport
  private readonly helper: HelperWorld
  private readonly wc: WebContents
  /**
   * The device-metrics override currently owned by the harness (background
   * 1440×900 for hidden pages, or the scaled desktop letterbox for narrow
   * panes). Kept here so temporary overrides (screenshots) can restore it and
   * so input dispatch knows the CSS→widget scale.
   */
  private viewportEmulation: { params: ViewportEmulationParams; inputScale: number } | null = null

  constructor(wc: WebContents) {
    this.wc = wc
    // The transport's hooks fire *after* the helper is constructed, so the
    // closures below safely capture `this.helper` even though TS cannot know
    // it yet (assigned on the next line).
    this.transport = new CdpTransport(wc, {
      onMainFrameReset: () => this.helper?.onMainFrameReset(),
      onMainExecutionContextDestroyed: () => this.helper?.onMainExecutionContextDestroyed(),
      onDetach: () => this.helper?.onDetach(),
      onAttachedTarget: (sessionId) => this.helper
        ? this.helper.ensureHelperInstalled(sessionId)
        : Promise.resolve(),
    })
    this.helper = new HelperWorld(this.transport)
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    return this.transport.send(method, params, sessionId)
  }

  async sendJson(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<CdpResult> {
    return this.transport.sendJson(method, params, sessionId)
  }

  async attach(): Promise<void> {
    return this.transport.attach()
  }

  async detach(): Promise<void> {
    return this.transport.detach()
  }

  async ensureReady(): Promise<void> {
    await this.transport.attach()
    await this.helper.ensureHelperInstalled()
    await this.helper.ensureMainWorldContext()
  }

  async evaluatePageFunction(
    source: string | ((...args: never[]) => unknown),
    args: unknown[] = [],
    options: EvaluatePageFunctionOptions = {},
  ): Promise<unknown> {
    return this.helper.evaluatePageFunction(source, args, options)
  }

  async waitForLoadState(
    state: 'load' | 'domcontentloaded' = 'load',
    timeoutMs = 5_000,
    pollIntervalMs = 100,
  ): Promise<void> {
    await this.transport.attach()
    const lifecycleState = state === 'domcontentloaded' ? 'domcontentloaded' : 'load'
    const startedAt = Date.now()
    while (true) {
      if (this.transport.hasLifecycleState(lifecycleState)) return
      const readyState = await this.evaluatePageFunction('document.readyState', [], { world: 'main', readonly: false }).catch(() => '')
      if (state === 'domcontentloaded' && (readyState === 'interactive' || readyState === 'complete')) return
      if (state === 'load' && readyState === 'complete') return
      if (Date.now() - startedAt > timeoutMs) {
        throw new Error(`waitForLoadState timed out after ${timeoutMs}ms.`)
      }
      const remaining = Math.max(0, timeoutMs - (Date.now() - startedAt))
      await this.transport.waitForLifecycleOrDelay(lifecycleState, Math.min(pollIntervalMs, remaining))
    }
  }

  async getViewport(): Promise<BrowserPageViewport> {
    const cdpViewport = await this.getViewportViaCdp().catch(() => null)
    if (cdpViewport) return cdpViewport
    const value = await this.helper.callHelper('viewport', [])
    const record = valueRecord(value)
    return {
      width: Number(record.width) || 0,
      height: Number(record.height) || 0,
      deviceScaleFactor: Number(record.deviceScaleFactor) || 1,
      scrollX: Number(record.scrollX) || 0,
      scrollY: Number(record.scrollY) || 0,
    }
  }

  async observe(
    maxTextChars = 4_000,
    axMaxChars = 16_000,
    options: { preserveAxBaseline?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('observe', [maxTextChars, axMaxChars, options]))
  }

  /** Accessibility-tree snapshot with `[ref=eN]` handles; `root` scopes to one ref. */
  async axSnapshot(options: { maxChars?: number; root?: string; mode?: 'full' | 'diff' | 'auto' } = {}): Promise<BrowserPageAxSnapshot> {
    const record = valueRecord(await this.helper.callHelper('axSnapshot', [options]))
    return {
      text: typeof record.text === 'string' ? record.text : '',
      truncated: record.truncated === true,
      nodeCount: Number(record.nodeCount) || 0,
      refCount: Number(record.refCount) || 0,
      lineCount: Number(record.lineCount) || 0,
      maxChars: Number(record.maxChars) || 0,
      mode: record.mode === 'diff' ? 'diff' : 'full',
      changed: typeof record.changed === 'number' ? record.changed : null,
    }
  }

  /** Lean page snapshot (top controls, focus, dialogs) for post-action deltas. */
  async compactObserve(): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('compactObserve', []))
  }

  /** Visible links matching text/href substrings, with locators. */
  async findLinks(query: { text?: string; href?: string }, limit?: number): Promise<unknown[]> {
    const result = await this.helper.callHelper('findLinks', [query ?? {}, limit ?? 50])
    return Array.isArray(result) ? result : []
  }

  /** Visible elements whose text contains the query, with locators. */
  async searchText(query: string, limit?: number): Promise<unknown[]> {
    const result = await this.helper.callHelper('searchText', [query, limit ?? 30])
    return Array.isArray(result) ? result : []
  }

  /** Parse an HTML string (e.g. fetched markup) into { title, links, text }. */
  async parseHtml(html: string): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('parseHtml', [html]))
  }

  async inspectPage(options: BrowserPageInspectOptions): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('inspectPage', [options]))
  }

  async performLocatorAction(
    descriptor: BrowserPageLocatorDescriptor,
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<unknown> {
    if (!descriptor.frameSelectors?.length) return this.performLocatorActionOnce(descriptor, action, payload)
    // Frame-scoped locators: a miss while the frame's document is still the
    // initial about:blank / loading, or while its cross-site document has not
    // yet attached as an out-of-process session, is not final. Re-resolve the
    // frame chain and retry within the settle budget; a genuine miss in a
    // settled frame still fails fast.
    const budgetMs = Math.max(0, Number(payload.settleTimeoutMs) || 0) || FRAME_SETTLE_DEFAULT_MS
    const deadline = Date.now() + budgetMs
    while (true) {
      const result = await this.performLocatorActionOnce(descriptor, action, payload)
      if (!isFrameScopedMiss(result) || Date.now() >= deadline) return result
      // `frameScopeState` is an action of the in-page performLocatorAction
      // dispatcher (same entry point as the locator actions), not a top-level
      // helper method.
      const state = valueRecord(
        await this.helper
          .callHelper('performLocatorAction', [descriptor, 'frameScopeState', { frameSelectors: descriptor.frameSelectors }])
          .catch(() => null),
      )
      const pending = Number(state.pending) || 0
      const opaque = Number(state.opaque) || 0
      if (pending === 0 && opaque === 0) return result
      await new Promise((resolve) => setTimeout(resolve, FRAME_SETTLE_POLL_MS))
    }
  }

  private async performLocatorActionOnce(
    descriptor: BrowserPageLocatorDescriptor,
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<unknown> {
    // A cross-origin iframe's DOM lives in its own CDP session, invisible to the
    // main isolated world. When the locator crosses such a boundary, resolve the
    // frame chain over CDP and run the in-page helper inside the deepest frame's
    // isolated world; `offset` translates that frame's coordinates to top-level.
    // `target` is null for same-origin chains (and chains we can't resolve at the
    // CDP layer), which keep running entirely in the main isolated world.
    const target = descriptor.frameSelectors?.length
      ? await this.resolveOopifTarget(descriptor).catch(() => null)
      : null
    const runHelper = (helperAction: string): Promise<unknown> => (
      target
        ? this.helper.callHelperInFrame(target.sessionId, target.frameId, 'performLocatorAction', [
          { ...descriptor, frameSelectors: undefined },
          helperAction,
          payload,
        ])
        : this.helper.callHelper('performLocatorAction', [descriptor, helperAction, payload])
    )
    const offsetX = target?.offsetX ?? 0
    const offsetY = target?.offsetY ?? 0

    if (action === 'check' || action === 'uncheck') {
      return this.performCheckAction(action === 'check', runHelper, offsetX, offsetY)
    }
    if (action === 'click' || action === 'dblclick' || action === 'hover') {
      const prep = valueRecord(await runHelper(action === 'dblclick' ? 'dblclickPrep' : action === 'hover' ? 'hoverPrep' : 'clickPrep'))
      if (prep.ok !== true) return prep
      // `{ force: true }` on a covered/hidden target already acted in-page
      // (element.click()); a real click here would only hit the cover.
      if (prep.dispatched === true) return prep
      const point = valueRecord(prep.point)
      const x = offsetX + Number(point.x)
      const y = offsetY + Number(point.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return {
          ...prep,
          ok: false,
          error: typeof prep.error === 'string'
            ? prep.error
            : 'element does not have a clickable bounding box',
        }
      }
      if (action === 'dblclick') {
        await this.dispatchDoubleClick({ x, y })
      } else if (action === 'hover') {
        await this.dispatchMouseMove({ x, y })
      } else {
        await this.dispatchMouseClick({ x, y })
      }
      return prep
    }
    if (action === 'fill' || action === 'clear' || action === 'replaceText') {
      const prep = valueRecord(await runHelper('fillPrep'))
      if (prep.ok !== true) return prep
      const point = valueRecord(prep.point)
      const x = offsetX + Number(point.x)
      const y = offsetY + Number(point.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return {
          ...prep,
          ok: false,
          error: typeof prep.error === 'string'
            ? prep.error
            : 'element does not have a clickable bounding box',
        }
      }
      // Use native input for replacement so Slate/ProseMirror/Discord-style
      // editors observe real focus, selection, beforeinput/input, and text
      // insertion instead of an unsafe DOM textContent/value assignment.
      // (A forced prep on a covered field already focused it in-page.)
      if (prep.dispatched !== true) await this.dispatchMouseClick({ x, y })
      await this.dispatchKeypress({
        key: 'A',
        modifiers: [process.platform === 'darwin' ? 'meta' : 'control'],
      })
      const value = action === 'clear' ? '' : String(payload.value ?? '')
      if (value) {
        await this.insertText(value)
      } else {
        await this.dispatchKeypress({ key: 'Backspace', modifiers: [] })
      }
      return prep
    }
    if (action === 'type' || action === 'press') {
      const prep = valueRecord(await runHelper('clickPrep'))
      if (prep.ok !== true) return prep
      // Cross-origin input must be focused via a real top-level click first;
      // `insertText`/keypress dispatch to whatever frame currently holds focus.
      if (target && prep.dispatched !== true) {
        const point = valueRecord(prep.point)
        const x = offsetX + Number(point.x)
        const y = offsetY + Number(point.y)
        if (Number.isFinite(x) && Number.isFinite(y)) await this.dispatchMouseClick({ x, y })
      }
      if (action === 'type') {
        await this.insertText(String(payload.value ?? ''))
      } else {
        const modifiers = Array.isArray(payload.modifiers)
          ? payload.modifiers.filter((modifier): modifier is BrowserPageInputModifiers[number] => (
            modifier === 'alt' ||
            modifier === 'control' ||
            modifier === 'meta' ||
            modifier === 'shift'
          ))
          : []
        await this.dispatchKeypress({
          key: String(payload.key || ''),
          modifiers,
        })
      }
      return prep
    }
    return runHelper(action)
  }

  /**
   * check()/uncheck() with Playwright's contract: read the state, drive a real
   * click through the normal actionability path (which may land on the
   * control's label when the native input is visually hidden), then re-read
   * the state AFTER the input round trip so frameworks that flush
   * `aria-checked`/`checked` asynchronously are observed correctly. The old
   * in-page synthetic `click()` re-read synchronously and reported "element
   * is not checked" on widgets that had in fact toggled.
   */
  private async performCheckAction(
    want: boolean,
    runHelper: (helperAction: string) => Promise<unknown>,
    offsetX: number,
    offsetY: number,
  ): Promise<unknown> {
    const wanted = want ? 'checked' : 'unchecked'
    const before = valueRecord(await runHelper('checkedStateInfo'))
    if (before.ok !== true) return before
    if (before.state === wanted) return runHelper('describeTarget')
    if (!want && before.isRadio === true) {
      return { ok: false, error: 'Cannot uncheck radio button. Radio buttons can only be unchecked by selecting another radio button in the same group.' }
    }
    const prep = valueRecord(await runHelper('clickPrep'))
    if (prep.ok !== true) return prep
    if (prep.dispatched !== true) {
      const point = valueRecord(prep.point)
      const x = offsetX + Number(point.x)
      const y = offsetY + Number(point.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { ...prep, ok: false, error: 'element does not have a clickable bounding box' }
      }
      await this.dispatchMouseClick({ x, y })
    }
    const deadline = Date.now() + CHECK_STATE_SETTLE_MS
    while (true) {
      const after = valueRecord(await runHelper('checkedStateInfo'))
      // 'error' = the widget exposes no checked state to verify; trust the click.
      if (after.state === wanted || after.state === 'error') return prep
      if (Date.now() >= deadline) {
        return { ...prep, ok: false, error: want ? 'element is not checked' : 'element is still checked' }
      }
      await new Promise((resolve) => setTimeout(resolve, CHECK_STATE_POLL_MS))
    }
  }

  async selectModernControlOption(controlMatcher: unknown, optionMatcher: unknown): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('selectModernControlOption', [controlMatcher, optionMatcher]))
  }

  async resolveDomNodeRect(nodeId: string): Promise<Rectangle | null> {
    const cdpBox = await this.resolveCssNodeRectWithCdp(nodeId).catch(() => null)
    if (cdpBox) return cdpBox
    const helperBox = await this.helper.callHelper('resolveDomNodeRect', [nodeId]).catch(() => null)
    const box = valueRecord(helperBox)
    const x = Number(box.x)
    const y = Number(box.y)
    const width = Number(box.width)
    const height = Number(box.height)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) return null
    return { x, y, width, height }
  }

  async scrollDomNode(nodeId: string, deltaX: number, deltaY: number): Promise<boolean> {
    return Boolean(await this.helper.callHelper('scrollDomNode', [nodeId, deltaX, deltaY]))
  }

  dispatchMouseClick(input: BrowserPageClickInput): Promise<void> {
    return dispatchMouseClick(this.sendJsonForInput, input)
  }

  dispatchDoubleClick(input: BrowserPageClickInput): Promise<void> {
    return dispatchDoubleClick(this.sendJsonForInput, input)
  }

  dispatchMouseMove(
    point: BrowserPagePoint,
    modifiers?: BrowserPageInputModifiers,
    pressedButton?: BrowserPageMouseButton,
  ): Promise<void> {
    return dispatchMouseMove(this.sendJsonForInput, point, modifiers, pressedButton)
  }

  dispatchMouseButton(input: MouseButtonEventInput): Promise<void> {
    return dispatchMouseButton(this.sendJsonForInput, input)
  }

  dispatchDrag(input: BrowserPageDragInput): Promise<void> {
    return dispatchDrag(this.sendJsonForInput, input)
  }

  dispatchWheel(input: BrowserPageScrollInput): Promise<{ x: number; y: number; deltaX: number; deltaY: number }> {
    return dispatchWheel(this.sendJsonForInput, () => this.getViewport(), input)
  }

  dispatchKeypress(input: BrowserPageKeypressInput): Promise<void> {
    // Ordered ahead of the CDP dispatch so the host renderer knows this key is
    // the agent's before the page can forward it as a website keybinding. The
    // mute is settled to a short grace once the renderer has acknowledged the
    // key, so a slow renderer cannot outlive a fixed window — and settled at
    // the cap regardless, so a dispatch that never acknowledges cannot leave
    // the tab's in-flight count raised.
    announceSyntheticKeyInput(this.wc)
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      clearTimeout(capTimer)
      announceSyntheticKeyInput(this.wc, { phase: 'end' })
    }
    const capTimer = setTimeout(settle, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS)
    return dispatchKeypress(this.sendJsonForInput, input).finally(settle)
  }

  insertText(text: string): Promise<void> {
    return insertText(this.sendJsonForInput, text)
  }

  async captureScreenshot(options: BrowserPageScreenshotOptions = {}): Promise<BrowserPageScreenshotResult> {
    const result = await this.transport.sendJson('Page.captureScreenshot', options as Record<string, unknown>)
    if (typeof result.data !== 'string' || result.data.length === 0) {
      throw new Error('Page.captureScreenshot did not return image data.')
    }
    return { data: result.data }
  }

  private readonly sendJsonForInput = (method: string, params?: Record<string, unknown>): Promise<CdpResult> => {
    // Under a scaled device-metrics override CDP input coordinates are widget
    // pixels while every point the harness computes is in CSS pixels.
    return this.transport.sendJson(method, scaleInputParams(method, params ?? {}, this.inputScale))
  }

  /** CSS→widget factor for CDP input while a scaled override is active; 1 otherwise. */
  get inputScale(): number {
    return this.viewportEmulation?.inputScale ?? 1
  }

  hasViewportEmulation(): boolean {
    return this.viewportEmulation !== null
  }

  get viewportEmulationParams(): ViewportEmulationParams | null {
    return this.viewportEmulation?.params ?? null
  }

  /** Applies and remembers a device-metrics override owned by the harness. */
  async applyViewportEmulation(params: ViewportEmulationParams, inputScale = 1): Promise<void> {
    const sent = withViewportOverrideDefaults(params)
    await this.transport.sendJson('Emulation.setDeviceMetricsOverride', sent)
    this.viewportEmulation = { params: sent, inputScale }
  }

  /** Drops the harness-owned override and restores the page's real layout. */
  async clearViewportEmulation(): Promise<void> {
    this.viewportEmulation = null
    await this.transport.sendJson('Emulation.clearDeviceMetricsOverride', {})
  }

  /**
   * Runs `fn` under a one-off device-metrics override (screenshots of pages
   * with no laid-out surface) and then restores whatever override the harness
   * owned before — clearing outright would silently drop the background or
   * desktop-letterbox emulation for the rest of the turn.
   */
  async withTemporaryViewportOverride<T>(params: ViewportEmulationParams, fn: () => Promise<T>): Promise<T> {
    await this.transport.sendJson('Emulation.setDeviceMetricsOverride', withViewportOverrideDefaults(params))
    try {
      return await fn()
    } finally {
      const owned = this.viewportEmulation
      if (owned) {
        await this.transport
          .sendJson('Emulation.setDeviceMetricsOverride', owned.params)
          .catch(() => undefined)
      } else {
        await this.transport.sendJson('Emulation.clearDeviceMetricsOverride', {}).catch(() => undefined)
      }
    }
  }

  /**
   * Reads the viewport via `Page.getLayoutMetrics` so the call works before
   * the isolated-world helper is installed (e.g. immediately after attach).
   * Newer Chromium emits `cssVisualViewport` directly in CSS pixels; older
   * builds expose only `visualViewport`. DPR is derived as the ratio between
   * device-pixel and CSS-pixel widths when both are present, defaulting to 1.
   *
   * TODO: When the minimum supported Electron version always reports
   * `cssVisualViewport`, drop the helper-world fallback in `getViewport()`.
   */
  private async getViewportViaCdp(): Promise<BrowserPageViewport | null> {
    const result = await this.transport.sendJson('Page.getLayoutMetrics')
    const cssVisual = valueRecord(result.cssVisualViewport)
    const visual = valueRecord(result.visualViewport)
    const cssViewport = Object.keys(cssVisual).length ? cssVisual : visual
    const width = Number(cssViewport.clientWidth)
    const height = Number(cssViewport.clientHeight)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
    const scrollX = Number(cssViewport.pageX ?? cssViewport.offsetX ?? 0) || 0
    const scrollY = Number(cssViewport.pageY ?? cssViewport.offsetY ?? 0) || 0
    let deviceScaleFactor = 1
    if (Object.keys(cssVisual).length && Object.keys(visual).length) {
      const cssWidth = Number(cssVisual.clientWidth)
      const devWidth = Number(visual.clientWidth)
      if (Number.isFinite(cssWidth) && cssWidth > 0 && Number.isFinite(devWidth) && devWidth > 0) {
        deviceScaleFactor = Math.max(1, devWidth / cssWidth)
      }
    }
    return {
      width: Math.max(0, Math.round(width)),
      height: Math.max(0, Math.round(height)),
      deviceScaleFactor,
      scrollX: Math.max(0, Math.round(scrollX)),
      scrollY: Math.max(0, Math.round(scrollY)),
    }
  }

  /**
   * Walks a locator's `frameSelectors` over CDP to find a target inside one or
   * more out-of-process iframes, which the main isolated world cannot reach. At
   * each hop it locates the iframe element, reads its content-box origin (to
   * accumulate a frame-local → top-level coordinate offset), resolves the
   * child's content frameId, and switches into that frame's CDP session.
   *
   * Returns the deepest frame's `sessionId`/`frameId` plus the accumulated
   * `offset`, or `null` when the chain is fully same-origin / not resolvable at
   * the CDP layer (callers then run entirely in the main isolated world).
   */
  private async resolveOopifTarget(
    descriptor: BrowserPageLocatorDescriptor,
  ): Promise<{ sessionId: string; frameId: string; offsetX: number; offsetY: number } | null> {
    const frameSelectors = descriptor.frameSelectors
    if (!frameSelectors?.length) return null
    let sessionId: string | undefined
    let frameId: string | null = null
    let offsetX = 0
    let offsetY = 0
    let crossedBoundary = false
    const startedAt = Date.now()
    const note = (step: string, details: Record<string, unknown> = {}): void => {
      console.info('[browser-harness:oopif] frame resolve', JSON.stringify({ step, elapsedMs: Date.now() - startedAt, sessionId: sessionId ?? 'top', ...details }))
    }
    for (const selector of frameSelectors) {
      const rootNodeId = await this.documentRootNodeId(sessionId)
      if (rootNodeId === null) {
        note('no-document-root', { selector })
        return null
      }
      const iframeNodeId = await this.querySelectorNodeId(rootNodeId, selector, sessionId)
      if (iframeNodeId === null) {
        note('frame-element-not-found', { selector })
        return null
      }
      const contentFrameId = await this.contentFrameId(iframeNodeId, sessionId)
      if (!contentFrameId) {
        note('no-content-frame-id', { selector, iframeNodeId })
        return null
      }
      let childSession = this.transport.getSessionForFrame(contentFrameId)
      if (!childSession) {
        // A frame missing from this session's own frame tree lives in another
        // process. Its session is registered asynchronously after
        // Target.attachedToTarget, so an action issued right after attach
        // (the first cell after a claim) must wait for it briefly rather than
        // fall through to the in-page path, which cannot see a cross-origin
        // document and reports "element not found" instantly.
        const sameProcess = await this.transport.frameBelongsToSession(contentFrameId, sessionId)
        if (!sameProcess) childSession = await this.transport.waitForFrameSession(contentFrameId, OOPIF_ATTACH_WAIT_MS)
        note(childSession ? 'attached-after-wait' : sameProcess ? 'same-process' : 'no-session-after-wait', { selector, contentFrameId })
      }
      // No child session means the iframe shares this process (same-origin);
      // the in-page helper resolves those, so defer to it.
      if (!childSession) return null
      // An in-page scrollIntoView inside a cross-origin frame cannot move the
      // parent, so a frame below the fold yields "no element is hit". Scroll
      // the frame element into view from its own (parent) session first; the
      // offsets below are measured after the scroll.
      await this.transport
        .sendJson('DOM.scrollIntoViewIfNeeded', { nodeId: iframeNodeId }, sessionId)
        .catch(() => undefined)
      const topLeft = await this.contentBoxTopLeft(iframeNodeId, sessionId)
      if (topLeft) {
        offsetX += topLeft.x
        offsetY += topLeft.y
      }
      sessionId = childSession
      frameId = contentFrameId
      crossedBoundary = true
    }
    if (!crossedBoundary || sessionId === undefined || frameId === null) return null
    return { sessionId, frameId, offsetX, offsetY }
  }

  /** Document root nodeId for the main session or a subordinate OOPIF session. */
  private async documentRootNodeId(sessionId?: string): Promise<number | null> {
    const documentResult = await this.transport.sendJson('DOM.getDocument', { depth: 0 }, sessionId)
    return numberFrom(valueRecord(documentResult.root).nodeId)
  }

  /** First element matching `selector` under `rootNodeId`, or null. */
  private async querySelectorNodeId(rootNodeId: number, selector: string, sessionId?: string): Promise<number | null> {
    const queryResult = await this.transport
      .sendJson('DOM.querySelector', { nodeId: rootNodeId, selector }, sessionId)
      .catch(() => ({} as CdpResult))
    const nodeId = numberFrom(queryResult.nodeId)
    return nodeId && nodeId !== 0 ? nodeId : null
  }

  /** Content (child document) frameId of an iframe element node, or null. */
  private async contentFrameId(nodeId: number, sessionId?: string): Promise<string | null> {
    const described = await this.transport
      .sendJson('DOM.describeNode', { nodeId }, sessionId)
      .catch(() => ({} as CdpResult))
    const node = valueRecord(described.node)
    return typeof node.frameId === 'string' ? node.frameId : null
  }

  /** Top-left of an element's content box, in its own session's coordinates. */
  private async contentBoxTopLeft(nodeId: number, sessionId?: string): Promise<{ x: number; y: number } | null> {
    const quadsResult = await this.transport
      .sendJson('DOM.getContentQuads', { nodeId }, sessionId)
      .catch(() => ({} as CdpResult))
    const quads = Array.isArray(quadsResult.quads) ? quadsResult.quads : []
    const quad = Array.isArray(quads[0]) ? quads[0] : null
    if (!quad || quad.length < 8) return null
    const xs = [numberFrom(quad[0]), numberFrom(quad[2]), numberFrom(quad[4]), numberFrom(quad[6])]
    const ys = [numberFrom(quad[1]), numberFrom(quad[3]), numberFrom(quad[5]), numberFrom(quad[7])]
    if (xs.some((value) => value === null) || ys.some((value) => value === null)) return null
    return {
      x: Math.min(...(xs as number[])),
      y: Math.min(...(ys as number[])),
    }
  }

  private async resolveCssNodeRectWithCdp(nodeId: string): Promise<Rectangle | null> {
    if (!nodeId.startsWith('css:')) return null
    const selector = nodeId.slice(4)
    if (!selector) return null
    const documentResult = await this.transport.sendJson('DOM.getDocument', { depth: 0, pierce: true })
    const root = valueRecord(documentResult.root)
    const rootNodeId = numberFrom(root.nodeId)
    if (rootNodeId === null) return null
    const queryResult = await this.transport.sendJson('DOM.querySelector', {
      nodeId: rootNodeId,
      selector,
    })
    const targetNodeId = numberFrom(queryResult.nodeId)
    if (targetNodeId === null || targetNodeId === 0) return null
    await this.transport.sendBestEffort('DOM.scrollIntoViewIfNeeded', { nodeId: targetNodeId })
    const boxModelResult = await this.transport.sendJson('DOM.getBoxModel', { nodeId: targetNodeId })
    const box = boxFromModel(boxModelResult.model)
    if (!box || box.width <= 0 || box.height <= 0) return null
    return box
  }
}

const browserPageSessions = new Map<number, {
  session: BrowserPageSession
  onDestroyed: () => void
}>()

export function getBrowserPageSession(wc: WebContents): BrowserPageSession {
  if (wc.isDestroyed()) throw new Error('BrowserPageSession target is destroyed.')
  const id = wc.id
  const existing = browserPageSessions.get(id)
  if (existing) return existing.session
  const session = new BrowserPageSession(wc)
  const onDestroyed = () => {
    browserPageSessions.delete(id)
    void session.detach().catch(() => undefined)
  }
  browserPageSessions.set(id, { session, onDestroyed })
  wc.once('destroyed', onDestroyed)
  return session
}

export async function releaseBrowserPageSession(wc: WebContents): Promise<void> {
  const entry = browserPageSessions.get(wc.id)
  if (!entry) return
  browserPageSessions.delete(wc.id)
  wc.removeListener('destroyed', entry.onDestroyed)
  await entry.session.detach()
}
