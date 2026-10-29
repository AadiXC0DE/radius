/**
 * Desktop-layout emulation for agent-driven pages that live in a narrow pane.
 *
 * A default 1200 px Radius window with the 420 px docked chat leaves the page
 * about 616 px wide, which is a phone breakpoint for most sites: hamburger
 * menus instead of nav bars, drawers instead of filter columns, search behind
 * an icon. In the Sep 26 2026 benchmark 458 of 465 errored browser_run
 * snapshots reported a 616×778 viewport, and the intercepting elements were
 * mobile drawers, mobile headers and collapsed search boxes.
 *
 * The fix is Chromium's device-metrics emulation with a `scale`: the page lays
 * out at a desktop width and the whole frame is drawn shrunk to fit the pane,
 * top-aligned, so the user still sees the page the agent is driving. Two
 * consequences drive the code below (both live-verified against the fork):
 *
 *   - CDP `Input.*` coordinates are WIDGET pixels, not emulated CSS pixels
 *     (Blink applies `InputEventsScaleForEmulation`). Every CSS-pixel point the
 *     harness computes from a bounding box must be multiplied by the scale
 *     before dispatch. Wheel deltas and key/text input are unaffected.
 *   - `Page.captureScreenshot` returns the emulated viewport, so the model sees
 *     the desktop layout and its coordinates stay in CSS pixels.
 */

export type ViewportEmulationParams = {
  width: number
  height: number
  deviceScaleFactor: number
  mobile: boolean
  scale?: number
  screenWidth?: number
  screenHeight?: number
  /** Skip Chromium's browser-side resize of the native view to width×height. */
  dontSetVisibleSize?: boolean
}

export type PaneSize = { width: number; height: number }

export type DesktopViewportPlan = {
  params: ViewportEmulationParams
  /** Multiply CSS-pixel input coordinates by this before CDP `Input.*` dispatch. */
  inputScale: number
  /** The real pane size the plan was computed from. */
  pane: PaneSize
}

/**
 * Layout viewport agent pages get when their pane is narrower than a desktop
 * breakpoint. 16:10 so screenshots keep a familiar desktop shape, and 1024 px
 * because it clears the common desktop media queries while keeping text as
 * large as the pane allows (the rendered size is bounded by pane width).
 */
export const AGENT_DESKTOP_VIEWPORT: PaneSize = { width: 1024, height: 640 }

export type ScreenshotClip = { x: number; y: number; width: number; height: number; scale: number }

/** Native surface copies use viewport-relative widget DIPs, not document CSS pixels. */
export function surfaceScreenshotRect(
  region: { x: number; y: number; width: number; height: number },
  inputScale: number,
): { x: number; y: number; width: number; height: number } {
  const x = Math.round(region.x * inputScale)
  const y = Math.round(region.y * inputScale)
  return {
    x,
    y,
    width: Math.max(1, Math.round((region.x + region.width) * inputScale) - x),
    height: Math.max(1, Math.round((region.y + region.height) * inputScale) - y),
  }
}

/** Public crops are viewport-relative; CDP clips are document-relative. */
export function documentScreenshotClip(
  region: { x: number; y: number; width: number; height: number },
  viewport: { scrollX: number; scrollY: number },
  scale = 1,
): ScreenshotClip {
  return { ...region, x: region.x + viewport.scrollX, y: region.y + viewport.scrollY, scale }
}

/**
 * `Page.captureScreenshot` clip for a page drawn scaled into a narrower pane.
 *
 * With device emulation active, Chromium's screenshot handler resizes the
 * native view to the emulated size for the capture and restores it afterwards
 * (PageHandler::CaptureScreenshot → RenderWidgetHostView::SetSize). For a
 * borrowed tab that means a 1024 px-wide view painted over the docked chat
 * for a frame or two on every observe/checkpoint screenshot. Asking for the
 * emulated viewport as a clip scaled by the letterbox factor keeps the view at
 * pane size (Chromium sizes it to clip × scale) and yields the pane's physical
 * resolution: 616 CSS px wide at the display's device scale factor. Returns
 * null when no scaled override is active so plain pages keep the default path.
 */
export function letterboxScreenshotClip(
  params: ViewportEmulationParams | null,
  inputScale: number,
  crop?: { x: number; y: number; width: number; height: number },
  viewport: { scrollX: number; scrollY: number } = { scrollX: 0, scrollY: 0 },
): ScreenshotClip | null {
  if (!params || !(params.width > 0) || !(params.height > 0)) return null
  if (!(inputScale > 0) || inputScale >= 1) return null
  const region = crop ?? { x: 0, y: 0, width: params.width, height: params.height }
  return documentScreenshotClip(region, viewport, inputScale)
}

/** Opt in with `INSPECTOR_AGENT_DESKTOP_VIEWPORT=1`; claims preserve the real pane by default. */
export function isDesktopViewportEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.INSPECTOR_AGENT_DESKTOP_VIEWPORT?.trim().toLowerCase()
  return raw === '1' || raw === 'on' || raw === 'true'
}

/** Coerces a `{ width, height }` probe result (e.g. from `window.innerWidth`) into a pane size. */
export function paneSizeFrom(value: unknown): PaneSize | null {
  if (!value || typeof value !== 'object') return null
  const width = Number((value as { width?: unknown }).width)
  const height = Number((value as { height?: unknown }).height)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return { width: Math.round(width), height: Math.round(height) }
}

/**
 * Null when the pane already has desktop width (or cannot be measured), so the
 * user's real layout is left alone. Otherwise the emulation fits the target
 * viewport inside the pane at a uniform scale (letterboxed: the frame is
 * top-aligned and the pane area below it shows the host background).
 */
export function computeDesktopViewportPlan(
  pane: PaneSize | null,
  target: PaneSize = AGENT_DESKTOP_VIEWPORT,
): DesktopViewportPlan | null {
  if (!pane || pane.width <= 0 || pane.height <= 0) return null
  if (pane.width >= target.width) return null
  const scale = Math.min(pane.width / target.width, pane.height / target.height)
  if (!(scale > 0) || scale >= 1) return null
  return {
    params: {
      width: target.width,
      height: target.height,
      // 0 keeps the display's real device scale factor.
      deviceScaleFactor: 0,
      mobile: false,
      scale,
      screenWidth: target.width,
      screenHeight: target.height,
      // Without this, Chromium's browser-side handler also resizes the page's
      // native RenderWidgetHostView to width×height
      // (WebContentsImpl::SetDeviceEmulationSize → RenderWidgetHostViewMac::
      // SetBounds). A borrowed tab is a ContentView beside the docked chat, so a
      // 1024 px-wide page view overlaps the chat view until the shell re-lays
      // out, and the chat transcript goes blank meanwhile (seen in dev,
      // Sep 29 2026). Blink still applies the layout viewport and scale; only
      // the visible-size resize is skipped.
      dontSetVisibleSize: true,
    },
    inputScale: scale,
    pane,
  }
}

const POINT_SCALED_METHODS = new Set(['Input.dispatchMouseEvent', 'Input.dispatchDragEvent'])

function scalePoint<T extends Record<string, unknown>>(point: T, scale: number): T {
  const next: Record<string, unknown> = { ...point }
  if (typeof point.x === 'number') next.x = point.x * scale
  if (typeof point.y === 'number') next.y = point.y * scale
  return next as T
}

/**
 * Rewrites CSS-pixel input coordinates into the widget pixels Chromium expects
 * while a scaled device-metrics override is active. Deltas (wheel) and
 * non-positional fields pass through untouched.
 */
export function scaleInputParams(
  method: string,
  params: Record<string, unknown>,
  scale: number,
): Record<string, unknown> {
  if (scale === 1 || !(scale > 0)) return params
  if (POINT_SCALED_METHODS.has(method)) return scalePoint(params, scale)
  if (method === 'Input.dispatchTouchEvent' && Array.isArray(params.touchPoints)) {
    return {
      ...params,
      touchPoints: params.touchPoints.map((point) => (
        point && typeof point === 'object' ? scalePoint(point as Record<string, unknown>, scale) : point
      )),
    }
  }
  return params
}
