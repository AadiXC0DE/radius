import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'

import {
  WEBSITE_KEYBINDING_EVENT,
  type WebsiteKeybindingEventDetail,
} from '@renderer/lib/shortcuts/keybindings-state'
import { resolveSolWebUiBranding } from '@renderer/shared/browser-branding'

export type WebContentsLike = ElectronWebContents
export type BoundContentViewElement = ContentViewElement

const SOL_CONTENTVIEW_BRANDING = resolveSolWebUiBranding()

type NativeContentViewProps = Omit<
  React.JSX.IntrinsicElements['contentview'],
  'ref' | 'webContents' | 'inputMode'
>

export interface ContentViewportHandle {
  readonly element: BoundContentViewElement | null
  focus: () => boolean
  isBoundTo: (webContentsId: number) => boolean
}

export interface ContentViewportProps extends NativeContentViewProps {
  webContents: WebContentsLike
  allowchromehistory?: string
  allowchromesettings?: string
  allowchromewebui?: string
  browserLogo?: string
  browserName?: string
  inputMode?: React.JSX.IntrinsicElements['contentview']['inputMode']
  useragent?: string
  onBound?: (element: BoundContentViewElement, webContents: WebContentsLike) => void
  onBindError?: (error: unknown) => void
  onGuestFocus?: (element: BoundContentViewElement, webContents: WebContentsLike) => void
}

export function findBoundContentViewport(
  container: ParentNode | null,
  webContentsId: number,
): BoundContentViewElement | null {
  if (!container) return null
  const views = Array.from(container.querySelectorAll('contentview')) as BoundContentViewElement[]
  return views.find((view) => view.webContents?.id === webContentsId) ?? null
}

export function focusBoundContentViewport(
  container: ParentNode | null,
  webContentsId: number,
): boolean {
  const view = findBoundContentViewport(container, webContentsId)
  if (!view || typeof view.focusGuest !== 'function') return false
  return view.focusGuest()
}

type ContentViewNativeAttributes = NativeContentViewProps & {
  browserlogo?: string
  browsername?: string
}

const ContentViewport = forwardRef<ContentViewportHandle, ContentViewportProps>(
  function ContentViewport(
    {
      webContents,
      onBound,
      onBindError,
      onGuestFocus,
      browserLogo = SOL_CONTENTVIEW_BRANDING.browserLogo,
      browserName = SOL_CONTENTVIEW_BRANDING.browserName,
      inputMode,
      style,
      ...rest
    },
    forwardedRef,
  ) {
    const elementRef = useRef<BoundContentViewElement | null>(null)
    const onBoundRef = useRef(onBound)
    const onBindErrorRef = useRef(onBindError)
    const onGuestFocusRef = useRef(onGuestFocus)
    const [element, setElement] = useState<BoundContentViewElement | null>(null)

    onBoundRef.current = onBound
    onBindErrorRef.current = onBindError
    onGuestFocusRef.current = onGuestFocus

    const setElementRef = useCallback((value: ContentViewElement | null) => {
      if (elementRef.current === value) return
      elementRef.current = value as BoundContentViewElement | null
      setElement(elementRef.current)
    }, [])

    useImperativeHandle(forwardedRef, () => ({
      get element() {
        return elementRef.current
      },
      focus: () => {
        const view = elementRef.current
        if (!view || typeof view.focusGuest !== 'function') return false
        return view.focusGuest()
      },
      isBoundTo: (webContentsId: number) =>
        elementRef.current?.getBoundWebContentsId?.() === webContentsId ||
        elementRef.current?.webContents?.id === webContentsId,
    }), [])

    useEffect(() => {
      if (!element || webContents.isDestroyed) return

      let cancelled = false
      let bindAttempted = false
      let unbound = false
      const unbind = (view: BoundContentViewElement) => {
        if (unbound) return
        unbound = true
        try {
          void view.unbindWebContents()
        } catch (error) {
          onBindErrorRef.current?.(error)
        }
      }
      const bind = async () => {
        if (cancelled || !elementRef.current || webContents.isDestroyed) return
        try {
          const view = elementRef.current
          bindAttempted = true
          await view.bindWebContents(webContents)
          if (cancelled || webContents.isDestroyed) {
            unbind(view)
            return
          }
          onBoundRef.current?.(view, webContents)
        } catch (error) {
          onBindErrorRef.current?.(error)
        }
      }

      if (webContents.whenReady && webContents.ready === false) {
        webContents.whenReady().then(bind, (error) => {
          onBindErrorRef.current?.(error)
        })
      } else {
        void bind()
      }

      return () => {
        cancelled = true
        const view = element
        const boundWebContentsId = view.getBoundWebContentsId?.() ?? view.webContents?.id
        if (bindAttempted || boundWebContentsId === webContents.id) {
          unbind(view)
        }
      }
    }, [element, webContents])

    useEffect(() => {
      if (!element || webContents.isDestroyed) return
      const handleGuestFocus = (event: Event) => {
        // The native `guest-focus` event surfaces the originating
        // contents id either as a direct property on the event (older
        // builds) or as `detail.webContentsId` on a CustomEvent (newer
        // builds). Tolerate both shapes during the migration.
        const ev = event as CustomEvent<{ webContentsId?: number }> & {
          webContentsId?: number
        }
        const eventWebContentsId = Number(ev.webContentsId ?? ev.detail?.webContentsId)
        if (Number.isFinite(eventWebContentsId) && eventWebContentsId !== webContents.id) return
        onGuestFocusRef.current?.(element, webContents)
      }
      element.addEventListener('guest-focus', handleGuestFocus)
      return () => {
        element.removeEventListener('guest-focus', handleGuestFocus)
      }
    }, [element, webContents])

    useEffect(() => {
      if (!element || webContents.isDestroyed) return
      const handleIpcMessage = (event: Event) => {
        const ipcEvent = event as Event & {
          channel?: string
          args?: unknown
          detail?: { channel?: string; args?: unknown }
        }
        const channel = ipcEvent.channel ?? ipcEvent.detail?.channel
        if (channel !== 'browser-shell:keybinding-event') return
        const rawPayload = ipcEvent.args ?? ipcEvent.detail?.args
        const payload = (Array.isArray(rawPayload) ? rawPayload[0] : rawPayload) as
          | WebsiteKeybindingEventDetail
          | undefined
        if (!payload?.accelerator) return
        window.dispatchEvent(
          new CustomEvent<WebsiteKeybindingEventDetail>(WEBSITE_KEYBINDING_EVENT, {
            detail: {
              accelerator: payload.accelerator,
              defaultPrevented: Boolean(payload.defaultPrevented),
            },
          }),
        )
      }
      element.addEventListener('ipc-message', handleIpcMessage)
      return () => {
        element.removeEventListener('ipc-message', handleIpcMessage)
      }
    }, [element, webContents])

    const contentViewStyle =
      typeof style === 'object' && style !== null ? style : undefined
    const contentViewAttributes = {
      ...rest,
      browserlogo: browserLogo,
      browsername: browserName,
    } as ContentViewNativeAttributes

    return (
      <contentview
        ref={setElementRef}
        webcontents-only=""
        inputMode={inputMode}
        {...contentViewAttributes}
        style={{
          position: 'relative',
          left: 0,
          top: 0,
          width: '100%',
          height: '100%',
          display: 'block',
          ...contentViewStyle,
        }}
      />
    )
  },
)

export default ContentViewport
