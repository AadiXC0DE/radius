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
import { letterboxScreenshotClip } from '../page-session/viewport-emulation.ts'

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
  timeoutMs: number,
  label: string,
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
    const shot = await withTimeout(
      session.captureScreenshot({
        format: options.format,
        ...(options.format === 'jpeg' ? { quality: options.quality } : {}),
        ...(options.crop ? { clip: { ...options.crop, scale: 1 } } : {}),
        captureBeyondViewport: true,
        fromSurface: false,
      }),
      timeoutMs,
      label,
    )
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
  const viewport = await getBrowserHarnessViewportInfo(wc)
  const session = getBrowserPageSession(wc)
  // A letterboxed borrowed tab is captured as a clip scaled to its pane so the
  // capture never resizes the native view past the pane (see
  // letterboxScreenshotClip); otherwise a crop keeps CSS-pixel scale.
  const letterboxClip = letterboxScreenshotClip(session.viewportEmulationParams, session.inputScale, crop)
  const clip = letterboxClip ?? (crop ? { ...crop, scale: 1 } : undefined)
  let image: NativeImage
  let buffer: Buffer
  try {
    const cdpScreenshot = await withTimeout(
      session.captureScreenshot({
        format,
        ...(format === 'jpeg' ? { quality } : {}),
        ...(clip ? { clip } : {}),
        captureBeyondViewport: false,
        fromSurface: true,
      }),
      timeoutMs,
      label,
    )
    buffer = Buffer.from(cdpScreenshot.data, 'base64')
    image = nativeImage.createFromBuffer(buffer)
  } catch {
    image = await withTimeout(wc.capturePage(crop), timeoutMs, label) as NativeImage
    buffer = format === 'jpeg' ? image.toJPEG(quality) : image.toPNG()
  }
  if (image.isEmpty() || buffer.byteLength === 0) {
    try {
      buffer = await captureWithViewportOverride(wc, { format, quality, crop }, timeoutMs, label)
      image = nativeImage.createFromBuffer(buffer)
    } catch {
      // Keep the empty capture; the payload below already reports 0x0 honestly.
    }
  }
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
  }
  const observation = await buildBrowserHarnessObservation(wc, context, {
    maxTextChars: BROWSER_VISIBLE_DOM_TEXT_LIMIT,
    screenshot,
    preserveAxBaseline: observationOptions.preserveAxBaseline,
  })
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
