import { nativeImage, type NativeImage, type WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import {
  BROWSER_STATE_TEXT_LIMIT,
  BROWSER_VISIBLE_DOM_TEXT_LIMIT,
} from './browser-harness-constants.ts'
import {
  buildBrowserHarnessObservation,
  getBrowserHarnessViewportInfo,
  normalizeBrowserHarnessTab,
} from './browser-harness-observation.ts'
import { parseBrowserScreenshotInput } from './browser-harness-inputs.ts'
import { withTimeout } from './browser-harness-utils.ts'
import { getBrowserPageSession } from '../page-session/index.ts'
import { documentScreenshotClip, letterboxScreenshotClip, surfaceScreenshotRect } from '../page-session/viewport-emulation.ts'
import { inspectScreenshotPixels, serializeScreenshotCapture } from './screenshot-evidence.ts'
import { readOrNativeDialog } from '../../dialogs/javascript-dialog-registry.ts'

type BrowserHarnessDomSummary = {
  url: string
  title: string
  text: string
  links: Array<{ text: string; href: string }>
  inputs: Array<{ type: string; name: string; placeholder: string; label: string }>
  buttons: string[]
}

export async function getDomSummary(wc: WebContents): Promise<BrowserHarnessDomSummary | null> {
  try {
    const observation = await buildBrowserHarnessObservation(wc, undefined, {
      maxTextChars: BROWSER_STATE_TEXT_LIMIT,
    })
    return observation.dom as BrowserHarnessDomSummary
  } catch {
    return null
  }
}

// A page hosted in a zero-sized contentview (e.g. a side-chat panel whose
// browser area was never laid out) returns an empty capture without throwing.
// Emulating a real viewport forces layout so the capture shows actual page
// content instead of silently degrading to a 0x0 image.
async function captureWithViewportOverride(
  wc: WebContents,
  options: { format: 'png' | 'jpeg'; quality: number; crop?: { x: number; y: number; width: number; height: number } },
): Promise<Buffer> {
  const session = getBrowserPageSession(wc)
  // Restores the harness-owned override (background or desktop letterbox)
  // afterwards instead of clearing it for the rest of the turn.
  return session.withTemporaryViewportOverride({
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  }, async () => {
    const viewport = await session.getViewport()
    const shot = await session.captureScreenshot({
      format: options.format,
      ...(options.format === 'jpeg' ? { quality: options.quality } : {}),
      ...(options.crop ? { clip: documentScreenshotClip(options.crop, viewport) } : {}),
      captureBeyondViewport: true,
      fromSurface: false,
    })
    return Buffer.from(shot.data, 'base64')
  })
}

export async function captureBrowserScreenshot(
  wc: WebContents,
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
  label: string,
  observationOptions: { preserveAxBaseline?: boolean } = {},
): Promise<Record<string, unknown>> {
  const { crop, format, quality, timeoutMs } = parseBrowserScreenshotInput(input)
  let expired = false
  const deadline = Date.now() + timeoutMs
  const remaining = () => Math.max(0, deadline - Date.now())
  const assertActive = () => {
    if (expired || remaining() <= 0) throw new Error(`${label} capture budget ended`)
  }
  try {
    return await readOrNativeDialog<Record<string, unknown>>(wc.id, () => {
      const pending = serializeScreenshotCapture(wc, async () => {
        assertActive()
        return captureScreenshotTransaction(wc, context, { crop, format, quality }, observationOptions, remaining, assertActive)
      }, { queue: false })
      return withTimeout(pending, timeoutMs, label)
    }, async () => ({
      ok: true,
      tab: normalizeBrowserHarnessTab(context, wc),
      observation: await buildBrowserHarnessObservation(wc, context, observationOptions),
      note: 'Screenshot unavailable while a native JavaScript dialog is open. Respond using tab.dialogs.',
    }))
  } finally {
    expired = true
  }
}

async function captureScreenshotTransaction(
  wc: WebContents,
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  { crop, format, quality }: Pick<ReturnType<typeof parseBrowserScreenshotInput>, 'crop' | 'format' | 'quality'>,
  observationOptions: { preserveAxBaseline?: boolean },
  remaining: () => number,
  assertActive: () => void,
): Promise<Record<string, unknown>> {
  // Read-only stages can be abandoned safely. Never abandon the serialized
  // mutating fallback: it owns the viewport until the actual restore settles.
  const viewport = await withTimeout(getBrowserHarnessViewportInfo(wc), remaining(), 'Screenshot viewport')
  assertActive()
  const session = getBrowserPageSession(wc)
  // Copy the existing surface without changing device metrics or view size.
  // CDP capture temporarily resizes the view (even for a crop), which can leak
  // blank or crop-sized frames into a simultaneous screencast.
  const letterboxClip = letterboxScreenshotClip(session.viewportEmulationParams, session.inputScale, crop, viewport)
  const clip = letterboxClip ?? (crop ? documentScreenshotClip(crop, viewport) : undefined)
  const region = crop ?? {
    x: 0,
    y: 0,
    width: letterboxClip?.width ?? viewport.width,
    height: letterboxClip?.height ?? viewport.height,
  }
  const surfaceRect = surfaceScreenshotRect(region, session.inputScale * wc.getZoomFactor())
  let image: NativeImage
  let buffer: Buffer
  let captureMethod = 'surface'
  try {
    image = await withTimeout(wc.capturePage(surfaceRect), remaining(), 'Screenshot surface')
  } catch {
    assertActive()
    image = nativeImage.createEmpty()
  }
  assertActive()
  buffer = format === 'jpeg' ? image.toJPEG(quality) : image.toPNG()
  if (image.isEmpty() || buffer.byteLength === 0) {
    try {
      assertActive()
      captureMethod = 'cdp'
      const cdpScreenshot = await session.captureScreenshot({
        format,
        ...(format === 'jpeg' ? { quality } : {}),
        ...(clip ? { clip } : {}),
        captureBeyondViewport: false,
        fromSurface: true,
      })
      buffer = Buffer.from(cdpScreenshot.data, 'base64')
      image = nativeImage.createFromBuffer(buffer)
    } catch {
      // A zero-sized/hidden view may need the final viewport recovery below.
    }
  }
  if (image.isEmpty() || buffer.byteLength === 0) {
    try {
      assertActive()
      captureMethod = 'viewport-override'
      buffer = await captureWithViewportOverride(wc, { format, quality, crop })
      image = nativeImage.createFromBuffer(buffer)
    } catch {
      // Keep the empty capture; the payload below already reports 0x0 honestly.
    }
  }
  assertActive()
  const size = image.getSize()
  const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png'
  const imagePayload = !image.isEmpty() && size.width > 0 && size.height > 0 && buffer.byteLength > 0
    ? {
        mimeType,
        data: buffer.toString('base64'),
      }
    : undefined
  const screenshot = {
    width: size.width,
    height: size.height,
    // Image pixels per CSS pixel. A letterbox clip renders the emulated
    // viewport at pane resolution, so the ratio is pane/emulated × display DSF
    // rather than the display's factor alone.
    deviceScaleFactor: letterboxClip && size.width > 0 ? size.width / letterboxClip.width : viewport.deviceScaleFactor,
    mimeType,
    dataBytes: buffer.byteLength,
    captureMethod,
    evidence: inspectScreenshotPixels(image.toBitmap()),
  }
  const observation = await withTimeout(buildBrowserHarnessObservation(wc, context, {
    maxTextChars: BROWSER_VISIBLE_DOM_TEXT_LIMIT,
    screenshot,
    preserveAxBaseline: observationOptions.preserveAxBaseline,
  }), remaining(), 'Screenshot observation')
  return {
    ok: true,
    tab: normalizeBrowserHarnessTab(context, wc),
    width: screenshot.width,
    height: screenshot.height,
    deviceScaleFactor: screenshot.deviceScaleFactor,
    mimeType,
    dataBytes: screenshot.dataBytes,
    screenshot,
    observation,
    ...(imagePayload ? { image: imagePayload } : {}),
  }
}

export async function getVisibleDom(wc: WebContents, maxChars: number): Promise<Record<string, unknown>> {
  const textLimit = Math.max(0, Math.min(maxChars, 20_000))
  const observation = await buildBrowserHarnessObservation(wc, undefined, {
    maxTextChars: textLimit,
  })
  return observation.visibleDom
}
