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

/** The first widget frame that is laid out on the page, with its box in viewport CSS pixels. */
export async function locateCaptchaWidget(send: CdpSend): Promise<CaptchaWidget | null> {
  const document = await send('DOM.getDocument', { depth: -1, pierce: true })
  for (const frame of findCaptchaWidgetFrames(document.root)) {
    const model = await send('DOM.getBoxModel', { backendNodeId: frame.backendNodeId }).catch(() => null)
    const box = boxFromModel(model?.model)
    if (!box || box.width < MIN_WIDGET_SIDE || box.height < MIN_WIDGET_SIDE) continue
    return { kind: frame.kind, bounds: { x: box.x, y: box.y, width: box.width, height: box.height } }
  }
  return null
}
