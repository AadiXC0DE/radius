/**
 * `captcha.*` REPL global — Aside-parity helpers for CAPTCHA bypass that the
 * shipped `captcha-solver` skill depends on. Three methods, each returning
 * a post-action observation so the model can verify the page state.
 *
 *   captcha.click(page?, bounds)            -> Promise<observation>
 *   captcha.drag(page?, from, to, opts?)    -> Promise<observation>
 *   captcha.readText(page?, bounds?)        -> Promise<string | null>
 *
 * The leading `page?` argument is optional: Aside passes a Playwright Page,
 * but in Radius everything operates on the current `tab` web contents, so we
 * accept and ignore it for signature parity.
 */
import type { Rectangle, WebContents } from 'electron'

import { withTimeout } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_INPUT_TIMEOUT_MS } from '../constants.ts'
import {
  sendClickToWebContents,
  sendDragToWebContents,
  type BrowserRunCursorMove,
} from '../native-input.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'

import { runVisualOcr } from '../captcha-ocr.ts'

export type CaptchaFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
  getObservation: () => Promise<Record<string, unknown>>
  captureScreenshot: (input: unknown, label: string) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
}

const CLICK_SETTLE_MS = 3_000
const DRAG_SETTLE_MS = 2_000
const DEFAULT_DRAG_STEPS = 20

type Point = { x: number; y: number }

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function isPointLike(value: unknown): value is Point {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return finiteNumber(v.x) !== null && finiteNumber(v.y) !== null
}

function isRectLike(value: unknown): value is Rectangle {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    finiteNumber(v.x) !== null
    && finiteNumber(v.y) !== null
    && finiteNumber(v.width) !== null
    && finiteNumber(v.height) !== null
  )
}

/**
 * Aside passes the Playwright `page` as the first arg. In Radius the active
 * tab is implicit, so we shift it off when present. Returns the remaining
 * positional arguments in order.
 */
function stripLeadingPage(args: unknown[]): unknown[] {
  if (args.length === 0) return args
  const first = args[0]
  // A bare bounds/point object is the actual first positional arg, not a page.
  if (isRectLike(first) || isPointLike(first)) return args
  // Strings/numbers can't be a page either.
  if (first === null || first === undefined) return args.slice(1)
  if (typeof first === 'object') return args.slice(1)
  return args
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Exposed for unit tests. Builds the interpolated drag path from `from` to
 * `to` over `steps` linear segments (so `steps + 1` points total, including
 * both endpoints). Matches Aside's simple linear interpolation — no
 * human-like motion, no easing.
 */
export function buildDragPath(from: Point, to: Point, steps: number): Point[] {
  const n = Math.max(1, Math.floor(steps))
  const path: Point[] = []
  for (let i = 0; i <= n; i += 1) {
    const t = i / n
    path.push({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
    })
  }
  return path
}

/**
 * Computes the click target inside a CAPTCHA widget rect — left-center,
 * 15% in from the left edge. Mirrors Aside's
 * `x = bounds.x + bounds.width * 0.15; y = bounds.y + bounds.height / 2`.
 */
export function captchaClickTarget(bounds: Rectangle): Point {
  return {
    x: bounds.x + bounds.width * 0.15,
    y: bounds.y + bounds.height / 2,
  }
}

export function createCaptchaFacade(options: CaptchaFacadeOptions): Record<string, unknown> {
  const { wc } = options

  const click = async (...rawArgs: unknown[]) => {
    const args = stripLeadingPage(rawArgs)
    const bounds = args[0]
    if (!isRectLike(bounds)) {
      throw new Error('captcha.click expects bounds = { x, y, width, height } in viewport CSS pixels.')
    }
    const target = captchaClickTarget(bounds)
    await withTimeout(
      sendClickToWebContents(
        wc,
        { x: target.x, y: target.y, button: 'left', clickCount: 1 },
        options.cursor?.move,
      ),
      BROWSER_RUN_INPUT_TIMEOUT_MS,
      'captcha.click',
    )
    await options.recordAction?.({
      action: 'CLICK',
      source: 'captcha.click',
      ok: true,
      target: `captcha widget (${Math.round(target.x)}, ${Math.round(target.y)})`,
      x: target.x,
      y: target.y,
      button: 'left',
      clickCount: 1,
    })
    console.log('Clicked CAPTCHA widget.')
    await sleep(CLICK_SETTLE_MS)
    return options.getObservation()
  }

  const drag = async (...rawArgs: unknown[]) => {
    const args = stripLeadingPage(rawArgs)
    const from = args[0]
    const to = args[1]
    if (!isPointLike(from) || !isPointLike(to)) {
      throw new Error('captcha.drag expects from = {x,y} and to = {x,y} in viewport CSS pixels.')
    }
    const opts = args[2] && typeof args[2] === 'object' ? args[2] as Record<string, unknown> : {}
    const steps = finiteNumber(opts.steps) ?? DEFAULT_DRAG_STEPS
    const path = buildDragPath(from, to, steps)
    await withTimeout(
      sendDragToWebContents(wc, { path, button: 'left', modifiers: [] }, options.cursor?.move),
      BROWSER_RUN_INPUT_TIMEOUT_MS,
      'captcha.drag',
    )
    await options.recordAction?.({
      action: 'DRAG',
      source: 'captcha.drag',
      ok: true,
      target: `captcha drag (${Math.round(from.x)}, ${Math.round(from.y)}) -> (${Math.round(to.x)}, ${Math.round(to.y)})`,
      pointCount: path.length,
      button: 'left',
      modifiers: [],
    })
    await sleep(DRAG_SETTLE_MS)
    return options.getObservation()
  }

  const readText = async (...rawArgs: unknown[]) => {
    const args = stripLeadingPage(rawArgs)
    const boundsArg = args[0]
    const bounds = isRectLike(boundsArg) ? boundsArg : undefined
    // Raw screenshot (NOT annotated) — annotations would contaminate OCR.
    // Use PNG with crop when bounds provided; JPEG full-page otherwise.
    const screenshotInput = bounds
      ? { format: 'png' as const, crop: bounds }
      : { format: 'jpeg' as const, quality: 90 }
    const shot = await options.captureScreenshot(screenshotInput, 'captcha.readText')
    const image = shot && typeof shot === 'object' ? (shot as Record<string, unknown>).image : null
    if (!image || typeof image !== 'object') return null
    const { data, mimeType } = image as { data?: unknown; mimeType?: unknown }
    if (typeof data !== 'string' || typeof mimeType !== 'string' || data.length === 0) return null
    const text = await runVisualOcr({ mimeType, base64: data })
    await options.recordAction?.({
      action: 'TYPE',
      source: 'captcha.readText',
      ok: text !== null,
      target: bounds
        ? `captcha crop (${Math.round(bounds.x)}, ${Math.round(bounds.y)}, ${Math.round(bounds.width)}x${Math.round(bounds.height)})`
        : 'captcha full page',
      charCount: text ? text.length : 0,
    })
    return text
  }

  return { click, drag, readText }
}
