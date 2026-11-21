/**
 * Pure helpers underpinning `newtab-host-bridge.ts`. Lives in its own module
 * (with no path-aliased imports) so the contracts can be unit tested with the
 * repo's `node --test` harness without bringing in the `@shared/` resolver.
 */

import type { WebContentsHandle } from '../runtime/tab-manager'
import { recordChatDeliveryDiagnostic } from '../../../../shared/observability/chat-delivery-diagnostics'
import { isHostChannelForOtherSurfacesOnly } from '../../../../shared/radius-core-surfaces/capabilities'
import { parseRadiusCoreSurfaceUrl } from '../../../../shared/radius-core-surfaces/urls'

export type NewtabHostWebContents = Omit<WebContentsHandle, 'internalPages'> & {
  executeJavaScript?: <T = unknown>(code: string, expectedDocumentId?: string, options?: { userGesture?: boolean }) => Promise<T>
  internalPages?: {
    getInfo?: () => unknown
    onMessage?: (channel: string, handler: (payload: unknown) => void) => () => void
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
    refreshInfo?: () => Promise<unknown>
    whenReady?: () => Promise<unknown>
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

export type InternalPageMessageTarget = Pick<NewtabHostWebContents, 'internalPages' | 'sendToInternalPage'> & {
  id?: number
  executeJavaScript?: (code: string, expectedDocumentId?: string, options?: { userGesture?: boolean }) => Promise<unknown>
}

/**
 * Run a JS snippet inside the contentview. Returns the unwrapped boolean
 * acknowledgement, or `false` when the wrapper does not expose
 * `executeJavaScript` or the snippet rejects. Centralises the
 * `if (typeof wc.executeJavaScript !== 'function') return false` guard
 * that was repeated inline across the bridge helpers.
 */
export async function runInWebContents(
  wc: Pick<InternalPageMessageTarget, 'executeJavaScript'>,
  code: string,
): Promise<boolean> {
  if (typeof wc.executeJavaScript !== 'function') return false
  try {
    return Boolean(await wc.executeJavaScript(code))
  } catch {
    return false
  }
}

/**
 * Dispatch a `CustomEvent` of the named type into the contentview's window
 * with the supplied detail. The detail is JSON-serialised on the host side
 * so the page receives a structurally cloned payload.
 *
 * Returns the page's `true` acknowledgement, or `false` when the snippet
 * could not be executed.
 */
export function dispatchDomEventInWebContents(
  wc: NewtabHostWebContents,
  eventName: string,
  detail: unknown,
): Promise<boolean> {
  const eventJson = JSON.stringify(eventName)
  const detailJson = JSON.stringify(detail)
  return runInWebContents(
    wc,
    `
      (() => {
        const detail = ${detailJson};
        window.dispatchEvent(new CustomEvent(${eventJson}, { detail }));
        return true;
      })()
    `,
  )
}

function toInlineScriptValue(value: unknown): string {
  return JSON.stringify(value) ?? 'undefined'
}

/**
 * Deliver a contentview page message by executing the bridge's injected
 * dispatcher inside the page. This mirrors the native host-to-page path, but
 * avoids losing responses when a restored internal page is ready in DOM land
 * before every native contentview message sink is fully reattached.
 */
function dispatchContentViewPageMessageInWebContents(
  wc: Pick<InternalPageMessageTarget, 'executeJavaScript'>,
  channel: string,
  payload: unknown,
): void {
  const channelJson = toInlineScriptValue(channel)
  const payloadJson = toInlineScriptValue(payload)
  void runInWebContents(
    wc,
    `
      (() => {
        const dispatch = window.__dispatchContentViewPageMessage;
        if (typeof dispatch !== 'function') return false;
        return Boolean(dispatch(${channelJson}, ${payloadJson}));
      })()
    `,
  )
}

function isChannelForOtherSurfacesOnly(info: unknown, channel: string): boolean {
  const url = (info as { url?: unknown } | null)?.url
  const surface = typeof url === 'string' ? parseRadiusCoreSurfaceUrl(url) : null
  return Boolean(surface && isHostChannelForOtherSurfacesOnly(surface.surfaceName, channel))
}

/**
 * Prefer one native delivery. Legacy wrappers without postMessage retain
 * their fallback paths. A native enqueue is not a page acknowledgment.
 */
export function fanOutInternalPageMessage(
  wc: InternalPageMessageTarget,
  channel: string,
  payload: unknown,
): void {
  // The native internal-page bridge queues each send until the document's
  // bridge handshake and fences it on browser-stamped document identity, so
  // one delivery is enough. Re-dispatching through executeJavaScript made the
  // page parse every payload twice (multi-megabyte hydrate replies included);
  // that path only remains for wrappers without the native bridge.
  if (typeof wc.internalPages?.postMessage === 'function') {
    // getInfo reads the bridge's ready-document metadata, never the payload.
    // Missing info is normal during startup: native delivery queues for ready.
    let info: unknown
    try { info = wc.internalPages.getInfo?.() } catch { /* Readiness may change. */ }
    const allowed = info && typeof info === 'object'
      ? (info as { allowedEmbedderChannels?: unknown }).allowedEmbedderChannels
      : undefined
    const context = () => ({
      channel,
      webContentsId: wc.id,
      ...(payload && typeof payload === 'object'
        && typeof (payload as { clientMessageId?: unknown }).clientMessageId === 'string'
        ? { clientMessageId: (payload as { clientMessageId: string }).clientMessageId } : {}),
    })
    // Focus intent and project branches go to whichever tab is active, so a
    // terminal, diffs or file page is offered channels only chat and new tab
    // take. Report a missing channel only where the page's surface should
    // have it, or where no surface declares it at all.
    if (Array.isArray(allowed) && !allowed.includes(channel)
      && !isChannelForOtherSurfacesOnly(info, channel)) {
      recordChatDeliveryDiagnostic('bridge.channel_not_allowed', {
        ...context(), reason: 'absent_from_ready_manifest',
      })
    }
    // Preserve native delivery even if metadata changes between observation
    // and send. Native document fencing and channel enforcement remain final.
    try { wc.internalPages.postMessage(channel, payload) } catch (error) {
      recordChatDeliveryDiagnostic('bridge.send_failed', {
        ...context(), reason: 'native_send_threw',
      })
      throw error
    }
    return
  }
  wc.internalPages?.send?.(channel, payload)
  wc.sendToInternalPage?.(channel, payload)
  dispatchContentViewPageMessageInWebContents(wc, channel, payload)
}
