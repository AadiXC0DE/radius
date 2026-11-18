/**
 * Finds a checkbox CAPTCHA widget on the page without help from page script.
 *
 * Cloudflare Turnstile draws its checkbox in an iframe inside a CLOSED shadow
 * root, so `document.querySelector('iframe')` returns nothing and the
 * accessibility tree has no node for it. In the Nov 2026 fleet runs two of
 * three SourceForge attempts concluded there was "no interactive challenge";
 * the third got through only by reading coordinates off a screenshot. The
 * debugger protocol sees through shadow roots of either mode, so the widget
 * frame and its box are read from there.
 */
import type { Rectangle } from 'electron'

import { boxFromModel } from '../page-session/cdp-utils.ts'

export type CaptchaWidgetKind = 'turnstile' | 'recaptcha' | 'hcaptcha'
export type CaptchaWidgetFrame = { kind: CaptchaWidgetKind; backendNodeId: number; src: string }
export type CaptchaWidget = { kind: CaptchaWidgetKind; bounds: Rectangle }
type CdpSend = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>

// The frame that holds the checkbox, not the challenge frame that opens after
// it (reCAPTCHA's `bframe`, hCaptcha's `frame=challenge`).
const WIDGET_FRAMES: Array<[CaptchaWidgetKind, RegExp]> = [
  ['turnstile', /^https:\/\/challenges\.cloudflare\.com\//i],
  ['recaptcha', /^https:\/\/(www\.)?(google\.com|recaptcha\.net)\/recaptcha\/(api2|enterprise)\/anchor/i],
  ['hcaptcha', /^https:\/\/([a-z0-9-]+\.)?hcaptcha\.com\/.*frame=checkbox/i],
]
// A widget smaller than this is a hidden or collapsed placeholder.
const MIN_WIDGET_SIDE = 20
const MAX_NODES = 200_000

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}

function attribute(node: Record<string, unknown>, name: string): string {
  const attributes = Array.isArray(node.attributes) ? node.attributes : []
  for (let index = 0; index + 1 < attributes.length; index += 2) {
    if (String(attributes[index]).toLowerCase() === name) return String(attributes[index + 1] ?? '')
  }
  return ''
}

/**
 * Walks a `DOM.getDocument({ depth: -1, pierce: true })` tree, including
 * shadow roots, frame documents and template content, and returns the widget
 * frames in document order.
 */
export function findCaptchaWidgetFrames(root: unknown): CaptchaWidgetFrame[] {
  const found: CaptchaWidgetFrame[] = []
  const stack: unknown[] = [root]
  let visited = 0
  while (stack.length && visited < MAX_NODES) {
    const node = record(stack.pop())
    if (!node) continue
    visited += 1
    if (String(node.nodeName ?? '').toUpperCase() === 'IFRAME') {
      const src = attribute(node, 'src')
      const match = WIDGET_FRAMES.find(([, pattern]) => pattern.test(src))
      const backendNodeId = Number(node.backendNodeId)
      if (match && Number.isFinite(backendNodeId)) found.push({ kind: match[0], backendNodeId, src })
    }
    // Reverse so the stack pops children in document order.
    const next: unknown[] = []
    for (const key of ['children', 'shadowRoots'] as const) {
      if (Array.isArray(node[key])) next.push(...(node[key] as unknown[]))
    }
    for (const key of ['contentDocument', 'templateContent'] as const) {
      if (node[key]) next.push(node[key])
    }
    for (let index = next.length - 1; index >= 0; index -= 1) stack.push(next[index])
  }
  return found
}

/** Where a click lands inside a checkbox widget: 15% in from the left, vertically centred. */
export function captchaClickPoint(bounds: Rectangle): { x: number; y: number } {
  return { x: bounds.x + bounds.width * 0.15, y: bounds.y + bounds.height / 2 }
}

type Viewport = { width: number; height: number }

async function readViewport(send: CdpSend): Promise<Viewport | null> {
  const metrics = await send('Page.getLayoutMetrics').catch(() => null)
  const viewport = record(metrics?.cssVisualViewport) ?? record(metrics?.visualViewport)
  const width = Number(viewport?.clientWidth)
  const height = Number(viewport?.clientHeight)
  return width > 0 && height > 0 ? { width, height } : null
}

async function readWidgetBox(send: CdpSend, backendNodeId: number): Promise<Rectangle | null> {
  const model = await send('DOM.getBoxModel', { backendNodeId }).catch(() => null)
  const box = boxFromModel(model?.model)
  if (!box || box.width < MIN_WIDGET_SIDE || box.height < MIN_WIDGET_SIDE) return null
  return { x: box.x, y: box.y, width: box.width, height: box.height }
}

// A click is dispatched at viewport coordinates, so the point it would land on
// has to be inside the viewport. An unknown viewport size is not held against the widget.
function clickLandsOnScreen(bounds: Rectangle, viewport: Viewport | null): boolean {
  if (!viewport) return true
  const point = captchaClickPoint(bounds)
  return point.x >= 0 && point.y >= 0 && point.x <= viewport.width && point.y <= viewport.height
}

/**
 * The checkbox widget to click, with its box in viewport CSS pixels. A widget
 * already on screen wins; otherwise the first laid-out one is scrolled into
 * view and measured again, so the click never goes to off-screen coordinates
 * (a checkbox below the fold of a long form).
 */
export async function locateCaptchaWidget(send: CdpSend): Promise<CaptchaWidget | null> {
  const document = await send('DOM.getDocument', { depth: -1, pierce: true })
  const viewport = await readViewport(send)
  const laidOut: Array<{ frame: CaptchaWidgetFrame; bounds: Rectangle }> = []
  for (const frame of findCaptchaWidgetFrames(document.root)) {
    const bounds = await readWidgetBox(send, frame.backendNodeId)
    if (!bounds) continue
    if (clickLandsOnScreen(bounds, viewport)) return { kind: frame.kind, bounds }
    laidOut.push({ frame, bounds })
  }
  for (const { frame } of laidOut) {
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: frame.backendNodeId }).catch(() => null)
    const bounds = await readWidgetBox(send, frame.backendNodeId)
    if (bounds && clickLandsOnScreen(bounds, viewport)) return { kind: frame.kind, bounds }
  }
  return null
}
