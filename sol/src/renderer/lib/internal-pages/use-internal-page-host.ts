import { useEffect, useRef } from 'react'

import type {
  HostHandlerMap,
  InternalPage,
  PageChannel,
  PagePayload,
} from '@shared/internal-pages/define'

// Host-side counterpart to `useContentViewPage`. Subscribes to
// `internal-page-message` events on the given `<contentview>` element and
// dispatches each one to the matching channel handler from the page's
// contract.
//
//   import { NEWTAB_PAGE } from '@shared/internal-pages/contracts/newtab'
//   useInternalPageHost(contentView, NEWTAB_PAGE, {
//     'newtab:open-url': ({ url }) => loadAddress(url),
//     'newtab:ready':    ({ url }) => { ... },
//   })
//
// Channel keys in `handlers` are constrained to the contract's page →
// host channels; payloads are inferred from the contract. Channels the
// embedder does not implement are silently ignored, matching the
// allowlist semantics on the page side. Multiple `useInternalPageHost`
// calls may target the same `contentView` for different pages — each
// listener filters by its own channel set.
export function useInternalPageHost<P extends InternalPage>(
  contentView: ContentViewElement | null,
  // Contract is consumed for type inference only; the runtime listener
  // dispatches purely by channel name. Underscore prefix tells TS+ESLint
  // we intentionally ignore the parameter value.
  _page: P,
  handlers: HostHandlerMap<P>,
): void {
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers

  useEffect(() => {
    if (!contentView) return

    const onMessage = (event: ContentViewInternalPageMessageEvent) => {
      const channel = event.channel as PageChannel<P>
      const handler = handlersRef.current[channel] as
        | ((payload: PagePayload<P, PageChannel<P>>) => void)
        | undefined
      if (handler) {
        handler(event.args as PagePayload<P, PageChannel<P>>)
      }
    }

    contentView.addEventListener('internal-page-message', onMessage as EventListener)
    return () => {
      contentView.removeEventListener(
        'internal-page-message',
        onMessage as EventListener,
      )
    }
    // The handler set is read through the ref above, so we only need to
    // re-subscribe when the channel set actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentView, ...Object.keys(handlers).sort()])
}
