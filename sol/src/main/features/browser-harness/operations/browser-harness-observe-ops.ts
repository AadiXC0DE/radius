import { nativeImage, type NativeImage, type WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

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

export async function captureBrowserScreenshot(
  wc: WebContents,
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
  label: string,
): Promise<Record<string, unknown>> {
  const { crop, format, quality, timeoutMs } = parseBrowserScreenshotInput(input)
  const viewport = await getBrowserHarnessViewportInfo(wc)
  let image: NativeImage
  let buffer: Buffer
  try {
    const cdpScreenshot = await withTimeout(
      getBrowserPageSession(wc).captureScreenshot({
        format,
        ...(format === 'jpeg' ? { quality } : {}),
        ...(crop ? { clip: { ...crop, scale: 1 } } : {}),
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
    deviceScaleFactor: viewport.deviceScaleFactor,
    mimeType,
    dataBytes: buffer.byteLength,
  }
  const observation = await buildBrowserHarnessObservation(wc, context, {
    maxTextChars: BROWSER_VISIBLE_DOM_TEXT_LIMIT,
    screenshot,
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
