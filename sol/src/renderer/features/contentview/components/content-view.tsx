import React, { forwardRef, useCallback, useEffect, useRef, useState } from 'react'

type NativeContentViewProps = React.JSX.IntrinsicElements['contentview']

type ContentViewProps = Omit<NativeContentViewProps, 'ref'> & {
  onStateChange?: (state: ContentViewState) => void
  onReady?: (state: ContentViewState) => void
  onDomReady?: (event: ContentViewDomReadyEvent) => void
  onDidNavigate?: (event: ContentViewDidNavigateEvent) => void
}

function assignRef(
  ref: React.ForwardedRef<ContentViewElement>,
  value: ContentViewElement | null,
) {
  if (typeof ref === 'function') {
    ref(value)
    return
  }
  if (ref && typeof ref === 'object') {
    ref.current = value
  }
}

const ContentView = forwardRef<ContentViewElement, ContentViewProps>(function ContentView(
  { onStateChange, onReady, onDomReady, onDidNavigate, ...rest },
  forwardedRef,
) {
  const localRef = useRef<ContentViewElement | null>(null)
  const [node, setNode] = useState<ContentViewElement | null>(null)
  const readyDeliveredRef = useRef(false)

  const setRefs = useCallback(
    (value: ContentViewElement | null) => {
      if (localRef.current === value) {
        return
      }
      localRef.current = value
      assignRef(forwardedRef, value)
      setNode(value)
    },
    [forwardedRef],
  )

  useEffect(() => {
    if (!node) {
      readyDeliveredRef.current = false
      return
    }
    if (!onStateChange && !onReady) return
    return node.observeState((state) => {
      onStateChange?.(state)
      if (state.ready) {
        if (!readyDeliveredRef.current) {
          readyDeliveredRef.current = true
          onReady?.(state)
        }
      } else {
        readyDeliveredRef.current = false
      }
    })
  }, [node, onReady, onStateChange])

  useEffect(() => {
    if (!node || !onDomReady) return
    node.addEventListener('dom-ready', onDomReady as EventListener)
    return () => {
      node.removeEventListener('dom-ready', onDomReady as EventListener)
    }
  }, [node, onDomReady])

  useEffect(() => {
    if (!node || !onDidNavigate) return
    node.addEventListener('did-navigate', onDidNavigate as EventListener)
    return () => {
      node.removeEventListener('did-navigate', onDidNavigate as EventListener)
    }
  }, [node, onDidNavigate])

  // Let React own the native element's lifetime so StrictMode does not race a
  // hand-managed create/destroy path for this V8-backed custom element.
  return <contentview ref={setRefs} {...rest} />
})

export default ContentView
