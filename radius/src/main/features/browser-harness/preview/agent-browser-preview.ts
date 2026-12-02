import { webContents as allWebContents, type NativeImage, type WebContents } from 'electron'

import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
} from '@shared/agent-runtime/agent-host-contracts'
import {
  BROWSER_HARNESS_PREVIEW_END_EVENT,
  BROWSER_HARNESS_PREVIEW_FRAME_EVENT,
  BROWSER_HARNESS_PREVIEW_MAX_SIDE_PX,
  BROWSER_HARNESS_PREVIEW_VISIBILITY_EVENT,
} from '@shared/browser-harness/preview-contracts'
import {
  getNativeBrowserShellCursorPresentation,
  subscribeNativeBrowserShellPresentation,
} from '@main/features/native-shell/native-browser-shell'

import { getBrowserHarnessTurn } from '../rpc/browser-harness-turn-registry.ts'
import { browserSessions } from '../session/index.ts'
import {
  AgentBrowserPreviewScheduler,
  PreviewVisibilityWatcher,
  type PreviewCapture,
} from './agent-browser-preview-scheduler.ts'

const CAPTURE_TIMEOUT_MS = 1_500

/** The shell only reports a cursor viewport for a tab whose view is on screen. */
function isTabOnScreen(webContentsId: number): boolean {
  return Boolean(getNativeBrowserShellCursorPresentation(webContentsId)?.viewport)
}

const visibilityWatcher = new PreviewVisibilityWatcher({
  visibilityOwner: (webContentsId) => getNativeBrowserShellCursorPresentation(webContentsId)?.sender ?? null,
  isVisible: (webContentsId) => {
    const wc = allWebContents.fromId(webContentsId)
    if (!wc || wc.isDestroyed()) return null
    return isTabOnScreen(webContentsId)
  },
  subscribeVisible: (webContentsId, onVisible) => {
    const presentation = getNativeBrowserShellCursorPresentation(webContentsId)
    // An existing off-screen owner still has a sender (only viewport is
    // null). No presentation means the shell has not attached yet; retry it.
    if (!presentation) return null
    return subscribeNativeBrowserShellPresentation(presentation.sender, () => {
      // A matching native viewport is positive evidence, including the
      // unfocused member of a split. A null viewport can also mean that state
      // and geometry revisions are briefly out of sync: do not turn every
      // intermediate presentation notification into an off-screen event.
      if (isTabOnScreen(webContentsId)) onVisible()
    })
  },
  send: (lease, event) => {
    getBrowserHarnessTurn(lease)?.webContents.send(BROWSER_HARNESS_PREVIEW_VISIBILITY_EVENT, event)
  },
})
const JPEG_QUALITY = 70

export function ownsAgentBrowserPreviewTargets(request: import('@shared/browser-harness/preview-contracts').BrowserHarnessPreviewResumeRequest): boolean {
  return visibilityWatcher.ownsTargets(request)
}

async function captureSessionPage(context: RadiusAgentHostBrowserHarnessContext): Promise<PreviewCapture | null> {
  const page = browserSessions.peek(context)?.activePage
  if (!page?.isLive()) return null
  const wc: WebContents = page.wc
  if (wc.isDestroyed()) return null
  // Surface copy only: unlike CDP capture it never resizes the view or
  // touches device metrics, so it cannot disturb the agent's own actions.
  let timeout: ReturnType<typeof setTimeout> | null = null
  const image = await Promise.race<NativeImage | null>([
    wc.capturePage(),
    new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), CAPTURE_TIMEOUT_MS) }),
  ]).finally(() => { if (timeout) clearTimeout(timeout) })
  if (!image || image.isEmpty() || wc.isDestroyed()) return null
  const size = image.getSize()
  if (size.width <= 0 || size.height <= 0) return null
  const scale = Math.min(1, BROWSER_HARNESS_PREVIEW_MAX_SIDE_PX / Math.max(size.width, size.height))
  const scaled = scale < 1
    ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'good' })
    : image
  const jpeg = scaled.toJPEG(JPEG_QUALITY)
  if (jpeg.byteLength === 0) return null
  const scaledSize = scaled.getSize()
  return {
    targetWebContentsId: wc.id,
    dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    width: scaledSize.width,
    height: scaledSize.height,
    url: wc.getURL(),
    title: wc.getTitle(),
    targetVisible: isTabOnScreen(wc.id),
    capturedAt: Date.now(),
  }
}

const scheduler = new AgentBrowserPreviewScheduler({
  hasTurn: (lease) => getBrowserHarnessTurn(lease) !== null,
  capture: captureSessionPage,
  sendFrame: (lease, frame) => {
    getBrowserHarnessTurn(lease)?.webContents.send(BROWSER_HARNESS_PREVIEW_FRAME_EVENT, frame)
    visibilityWatcher.noteFrame(lease, frame)
  },
  sendEnd: (lease, event) => {
    getBrowserHarnessTurn(lease)?.webContents.send(BROWSER_HARNESS_PREVIEW_END_EVENT, event)
  },
})

/**
 * Called after browser harness tool calls and input. Schedules a throttled
 * capture of the session's bound page for the chat that owns the turn.
 */
export function scheduleAgentBrowserPreview(context: RadiusAgentHostBrowserHarnessContext | undefined): void {
  try { scheduler.schedule(context) } catch { /* Never affect the tool call. */ }
}

/** Turn ended or lost its chat surface: stop capturing and tell the renderer. */
export function endAgentBrowserPreview(lease: RadiusAgentHostBrowserHarnessControlLease | undefined): void {
  visibilityWatcher.end(lease)
  scheduler.end(lease)
}
