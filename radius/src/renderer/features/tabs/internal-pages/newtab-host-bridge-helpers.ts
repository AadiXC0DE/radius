/**
 * Pure helpers underpinning `newtab-host-bridge.ts`. Lives in its own module
 * (with no path-aliased imports) so the contracts can be unit tested with the
 * repo's `node --test` harness without bringing in the `@shared/` resolver.
 */

import type { WebContentsHandle } from '../runtime/tab-manager'

export type NewtabHostWebContents = Omit<WebContentsHandle, 'internalPages'> & {
  executeJavaScript?: <T = unknown>(code: string, userGesture?: boolean) => Promise<T>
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
  executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown>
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

/**
 * Send a payload across every plumbing path the contentview wrapper might
 * expose. Different runtime variants expose different subsets, so we fan out
 * defensively. The newtab page only needs to receive the payload once via
 * its message handler.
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
    wc.internalPages.postMessage(channel, payload)
    return
  }
  wc.internalPages?.send?.(channel, payload)
  wc.sendToInternalPage?.(channel, payload)
  dispatchContentViewPageMessageInWebContents(wc, channel, payload)
}
