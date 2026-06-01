import type { Rectangle, WebContents } from 'electron'

import { CdpTransport } from './cdp-transport.ts'
import {
  boxFromModel,
  numberFrom,
  valueRecord,
  type CdpResult,
} from './cdp-utils.ts'
import { HelperWorld, type EvaluatePageFunctionOptions } from './helper-world.ts'
import {
  dispatchDoubleClick,
  dispatchDrag,
  dispatchKeypress,
  dispatchMouseClick,
  dispatchMouseMove,
  dispatchWheel,
  insertText,
} from './input-dispatch.ts'
import type {
  BrowserPageClickInput,
  BrowserPageDragInput,
  BrowserPageInputModifiers,
  BrowserPageInspectOptions,
  BrowserPageKeypressInput,
  BrowserPageLocatorDescriptor,
  BrowserPagePoint,
  BrowserPageScreenshotOptions,
  BrowserPageScreenshotResult,
  BrowserPageScrollInput,
  BrowserPageViewport,
} from './types.ts'

/**
 * Orchestrates the page-level API the rest of browser-harness depends on.
 * Composition rather than inheritance:
 *
 *   - `CdpTransport` owns the raw DevTools Protocol session lifecycle.
 *   - `HelperWorld` owns the SolBrowserHarness isolated-world bridge and
 *     `Runtime.evaluate` retries.
 *   - This class adds the page-domain methods (observe, locator actions,
 *     screenshots, native input dispatch, viewport).
 *
 * One instance is cached per WebContents id; see `getBrowserPageSession`.
 */
export class BrowserPageSession {
  private readonly transport: CdpTransport
  private readonly helper: HelperWorld

  constructor(wc: WebContents) {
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

  async observe(maxTextChars = 4_000): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('observe', [maxTextChars]))
  }

  async inspectPage(options: BrowserPageInspectOptions): Promise<Record<string, unknown>> {
    return valueRecord(await this.helper.callHelper('inspectPage', [options]))
  }

  async performLocatorAction(
    descriptor: BrowserPageLocatorDescriptor,
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<unknown> {
    if (action === 'click' || action === 'dblclick') {
      const prep = valueRecord(await this.helper.callHelper('performLocatorAction', [
        descriptor,
        action === 'click' ? 'clickPrep' : 'dblclickPrep',
        payload,
      ]))
      if (prep.ok !== true) return prep
      const point = valueRecord(prep.point)
      const x = Number(point.x)
      const y = Number(point.y)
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
      } else {
        await this.dispatchMouseClick({ x, y })
      }
      return prep
    }
    if (action === 'type' || action === 'press') {
      const prep = valueRecord(await this.helper.callHelper('performLocatorAction', [descriptor, 'clickPrep', payload]))
      if (prep.ok !== true) return prep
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
    return this.helper.callHelper('performLocatorAction', [descriptor, action, payload])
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

  dispatchMouseMove(point: BrowserPagePoint, modifiers?: BrowserPageInputModifiers): Promise<void> {
    return dispatchMouseMove(this.sendJsonForInput, point, modifiers)
  }

  dispatchDrag(input: BrowserPageDragInput): Promise<void> {
    return dispatchDrag(this.sendJsonForInput, input)
  }

  dispatchWheel(input: BrowserPageScrollInput): Promise<{ x: number; y: number; deltaX: number; deltaY: number }> {
    return dispatchWheel(this.sendJsonForInput, () => this.getViewport(), input)
  }

  dispatchKeypress(input: BrowserPageKeypressInput): Promise<void> {
    return dispatchKeypress(this.sendJsonForInput, input)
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
    return this.transport.sendJson(method, params ?? {})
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

const browserPageSessions = new Map<number, BrowserPageSession>()

export function getBrowserPageSession(wc: WebContents): BrowserPageSession {
  const existing = browserPageSessions.get(wc.id)
  if (existing && !wc.isDestroyed()) return existing
  const session = new BrowserPageSession(wc)
  browserPageSessions.set(wc.id, session)
  wc.once('destroyed', () => {
    browserPageSessions.delete(wc.id)
    void session.detach().catch(() => undefined)
  })
  return session
}

export async function releaseBrowserPageSession(wc: WebContents): Promise<void> {
  const session = browserPageSessions.get(wc.id)
  browserPageSessions.delete(wc.id)
  await session?.detach()
}
