import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import type {
  HostChannel,
  HostPayload,
  InternalPage,
  PageChannel,
  PageHandlerMap,
  PagePayload,
} from '@shared/internal-pages/define'

import type {
  ContentViewInternalPageInfo,
  ContentViewPageBridge,
} from './types'

export const CONTENT_VIEW_PAGE_READY_EVENT = 'electron-contentview-page-ready'

function readContentViewPageBridge(): ContentViewPageBridge | null {
  return typeof window !== 'undefined' ? (window.contentViewPage ?? null) : null
}

function subscribeContentViewPageBridge(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(CONTENT_VIEW_PAGE_READY_EVENT, listener)
  return () => window.removeEventListener(CONTENT_VIEW_PAGE_READY_EVENT, listener)
}

function readServerContentViewPageBridge(): ContentViewPageBridge | null {
  return null
}

interface UseContentViewPageResult<P extends InternalPage> {
  // Bridge metadata for the active internal page. `null` if the bridge has
  // not been injected (should never happen for Radius Core extension surfaces;
  // only relevant for SSR-style mounts).
  info: ContentViewInternalPageInfo | null
  // Send a message to the embedder. Channel must be declared in the
  // contract's `pageMessages`; payload is type-checked against the
  // declaration.
  post: <C extends PageChannel<P>>(
    channel: C,
    payload: PagePayload<P, C>,
  ) => void
  bridge: ContentViewPageBridge | null
}

// React hook over `window.contentViewPage`, parameterised by the page's
// contract for end-to-end type inference.
//
//   import { CHAT_PAGE } from '@shared/internal-pages/contracts/chat'
//   const { info, post } = useContentViewPage(CHAT_PAGE, {
//     'theme:changed': ({ theme }) => { ... },
//   })
//   post('newtab:open-url', { url: 'https://example.com' })  // typed
//
// Channel keys in `handlers` are constrained to the contract's host →
// page channels; payloads are inferred. Unknown channels are dropped at
// the bridge allowlist on the host side, so misuse is also prevented at
// runtime.
export function useContentViewPage<P extends InternalPage>(
  // The contract is consumed for type inference only; runtime behaviour
  // is identical regardless of which contract is supplied. Underscore
  // prefix tells TS+ESLint we intentionally ignore the parameter value.
  _page: P,
  handlers: PageHandlerMap<P> = {},
): UseContentViewPageResult<P> {
  const bridge = useSyncExternalStore(
    subscribeContentViewPageBridge,
    readContentViewPageBridge,
    readServerContentViewPageBridge,
  )

  // Hold the latest handler map in a ref so subscribers always call through
  // to the current implementation without re-subscribing.
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers

  const info: ContentViewInternalPageInfo | null = bridge?.info ?? null

  useEffect(() => {
    if (!bridge) return

    const channels = Object.keys(handlersRef.current) as HostChannel<P>[]
    const unsubscribers = channels.map((channel) =>
      bridge.onMessage(channel, (payload) => {
        const handler = handlersRef.current[channel] as
          | ((payload: HostPayload<P, HostChannel<P>>) => void)
          | undefined
        if (handler) handler(payload as HostPayload<P, HostChannel<P>>)
      }),
    )

    return () => {
      for (const unsubscribe of unsubscribers) {
        try {
          unsubscribe()
        } catch {
          // Bridge may have been torn down already; safe to ignore.
        }
      }
    }
    // The handler set is read through the ref above, so we only need to
    // re-subscribe when the channel set actually changes. Hashing
    // `Object.keys(handlers).sort()` keeps the dep array stable when the
    // shape is the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, ...Object.keys(handlers).sort()])

  const post = useMemo(
    () =>
      <C extends PageChannel<P>>(channel: C, payload: PagePayload<P, C>) => {
        bridge?.postMessage(channel, payload)
      },
    [bridge],
  )

  return { info, post, bridge }
}
