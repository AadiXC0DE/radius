import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import {
  WEBSITE_KEYBINDING_EVENT,
  type WebsiteKeybindingEventDetail,
} from '@renderer/lib/shortcuts/keybindings-state'
import {
  logShortcutDebug,
  shouldLogShortcutAcceleratorDebug,
} from '@renderer/lib/shortcuts/shortcut-debug'
import { resolveRadiusWebUiBranding } from '@renderer/shared/browser-branding'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import { isSyntheticInputActiveFor } from '@renderer/features/contentview/lib/synthetic-input-gate'
import {
  rendererContentViewHostService,
} from '@renderer/features/contentview/runtime/renderer-contentview-host-service'

export type WebContentsLike = ElectronWebContents
export type BoundContentViewElement = ContentViewElement

type ContentViewBindDiagnostics = {
  lastBindResult?: {
    previousWebContentsId?: number
    retainedFramePreviewAvailable?: boolean
    retainedFramePreviewShown?: boolean
    holderShouldShow?: boolean
    holderWasDiscarded?: boolean
    holderWasAlreadyContentVisible?: boolean
    elementVisible?: boolean
    viewportRectAvailable?: boolean
    holderRecentTabWarm?: boolean
    holderRecentTabWarmAgeMs?: number
    holderRecentTabWarmStartCount?: number
    holderRecentTabWarmCancelCount?: number
    holderRecentTabWarmFinishCount?: number
    holderRecentTabWarmBlockedCount?: number
    holderRecentTabWarmEvictedCount?: number
    holderRecentTabWarmPolicyLimit?: number
    holderRecentTabWarmActiveCount?: number
    holderRecentTabWarmHoldDurationMs?: number
    nativeViewportRectSyncCountSinceLastBind?: number
    nativeDuplicateViewportRectSyncCountSinceLastBind?: number
    nativeEmptyViewportRectSyncCountSinceLastBind?: number
    nativeViewportVisibilitySyncCountSinceLastBind?: number
    nativeDuplicateViewportVisibilitySyncCountSinceLastBind?: number
    nativeViewportRectWidth?: number
    nativeViewportRectHeight?: number
    nativeViewportRectEmpty?: boolean
    nativeVisualPropertiesSyncRequested?: boolean
    nativeViewportRectAgeMs?: number
    nativeViewportRectChangeAgeMs?: number
    nativeBindMs?: number
    nativeAttachViewMs?: number
    nativeShowHolderMs?: number
    nativeRetainedPreviewMs?: number
    nativeSurfaceIdLookupMs?: number
    nativeVisualPropertiesSyncMs?: number
    bindRoundTripMs?: number
    frameSinkIdValid?: boolean
    localSurfaceIdValid?: boolean
  } | null
}

type DiagnosticContentViewElement = BoundContentViewElement & {
  getGuestDiagnostics?: () => ContentViewBindDiagnostics | null
}

type ContentViewBindDiagnosticsEvent = Event & {
  webContentsId?: number
  bindResult?: ContentViewBindDiagnostics['lastBindResult']
  detail?: {
    webContentsId?: number
    bindResult?: ContentViewBindDiagnostics['lastBindResult']
  }
}

export interface ContentViewRetainedPreviewHiddenDetail {
  webContentsId: number
  elapsedMs: number | null
  freshFrame: boolean
  freshFrameSource: string | null
  bindToFreshFrameMs: number | null
  bindToFreshFrameActivationMs: number | null
  freshFrameObserverLagMs: number | null
  holderBoundToFreshFrameMs: number | null
  metadataAfterActivationCountSinceBound: number | null
  localSurfaceIdChangeCountSinceBound: number | null
}

const RADIUS_CONTENTVIEW_BRANDING = resolveRadiusWebUiBranding()
const CLEANSHOT_FOCUS_DEBUG_RUN_ID = 'cleanshot-input-focus-r1'

function shouldLogContentViewportDebug(): boolean {
  if (import.meta.env.VITE_RADIUS_VERBOSE_CONTENTVIEW_FOCUS_DEBUG === '1') {
    return true
  }
  try {
    return window.localStorage.getItem('radius:verbose-contentview-focus-debug') === '1'
  } catch {
    return false
  }
}

function rectForDebug(element: Element | null | undefined) {
  // Eager log arguments must not force layout when diagnostics are disabled.
  // Read the existing gate each time so live debug toggling keeps working.
  if (!element || !shouldLogContentViewportDebug()) return null
  const rect = element.getBoundingClientRect()
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

function summarizeElementForFocusDebug(element: Element | EventTarget | null | undefined) {
  if (!element || !(element instanceof Element)) return null
  return {
    tag: element.tagName,
    id: element.id || '',
    className: typeof element.className === 'string' ? element.className.slice(0, 120) : '',
  }
}

function focusDebugHypothesisForEvent(event: string): string {
  if (event.includes('guest-page') || event.includes('console')) return 'H4'
  if (event.includes('native') || event.includes('guest-')) return 'H2'
  return 'H1'
}

function logContentViewportDebug(
  event: string,
  data: Record<string, unknown> = {},
  hypothesisId = focusDebugHypothesisForEvent(event),
) {
  if (!shouldLogContentViewportDebug()) return
  const payload = {
    ...data,
    activeElement: summarizeElementForFocusDebug(document.activeElement),
    documentHasFocus: document.hasFocus(),
    event,
    href: window.location.href,
    nowMs: Math.round(window.performance.now()),
  }
  try {
    console.info(`[CV][${hypothesisId}] contentViewport.${event}`, payload)
  } catch {
    // Debug logging must not affect focus.
  }
  void window.browserShell?.debugLog?.({
    runId: CLEANSHOT_FOCUS_DEBUG_RUN_ID,
    hypothesisId,
    location: `contentViewport.${event}`,
    message: 'ContentViewport focus debug event',
    data: payload,
  }).catch(() => {})
}

function recordContentViewBindDiagnostics(
  view: BoundContentViewElement,
  webContentsId: number,
): void {
  const diagnostics = (view as DiagnosticContentViewElement).getGuestDiagnostics?.()
  const bindResult = diagnostics?.lastBindResult
  if (!bindResult) return
  logContentViewportDebug('bind:native-diagnostics', {
    webContentsId,
    bindResult,
  })
  recordBenchmarkEvent('contentViewport.bind.nativeDiagnostics', {
    webContentsId,
    previousWebContentsId: bindResult.previousWebContentsId,
    retainedFramePreviewAvailable: Boolean(bindResult.retainedFramePreviewAvailable),
    retainedFramePreviewShown: Boolean(bindResult.retainedFramePreviewShown),
    holderShouldShow: Boolean(bindResult.holderShouldShow),
    holderWasDiscarded: Boolean(bindResult.holderWasDiscarded),
    holderWasAlreadyContentVisible: Boolean(bindResult.holderWasAlreadyContentVisible),
    elementVisible: Boolean(bindResult.elementVisible),
    viewportRectAvailable: Boolean(bindResult.viewportRectAvailable),
    holderRecentTabWarm: Boolean(bindResult.holderRecentTabWarm),
    holderRecentTabWarmAgeMs: bindResult.holderRecentTabWarmAgeMs,
    holderRecentTabWarmStartCount: bindResult.holderRecentTabWarmStartCount,
    holderRecentTabWarmCancelCount: bindResult.holderRecentTabWarmCancelCount,
    holderRecentTabWarmFinishCount: bindResult.holderRecentTabWarmFinishCount,
    holderRecentTabWarmBlockedCount: bindResult.holderRecentTabWarmBlockedCount,
    holderRecentTabWarmEvictedCount: bindResult.holderRecentTabWarmEvictedCount,
    holderRecentTabWarmPolicyLimit: bindResult.holderRecentTabWarmPolicyLimit,
    holderRecentTabWarmActiveCount: bindResult.holderRecentTabWarmActiveCount,
    holderRecentTabWarmHoldDurationMs: bindResult.holderRecentTabWarmHoldDurationMs,
    nativeViewportRectSyncCountSinceLastBind:
      bindResult.nativeViewportRectSyncCountSinceLastBind,
    nativeDuplicateViewportRectSyncCountSinceLastBind:
      bindResult.nativeDuplicateViewportRectSyncCountSinceLastBind,
    nativeEmptyViewportRectSyncCountSinceLastBind:
      bindResult.nativeEmptyViewportRectSyncCountSinceLastBind,
    nativeViewportVisibilitySyncCountSinceLastBind:
      bindResult.nativeViewportVisibilitySyncCountSinceLastBind,
    nativeDuplicateViewportVisibilitySyncCountSinceLastBind:
      bindResult.nativeDuplicateViewportVisibilitySyncCountSinceLastBind,
    nativeViewportRectWidth: bindResult.nativeViewportRectWidth,
    nativeViewportRectHeight: bindResult.nativeViewportRectHeight,
    nativeViewportRectEmpty: Boolean(bindResult.nativeViewportRectEmpty),
    nativeVisualPropertiesSyncRequested: Boolean(bindResult.nativeVisualPropertiesSyncRequested),
    nativeViewportRectAgeMs: bindResult.nativeViewportRectAgeMs,
    nativeViewportRectChangeAgeMs: bindResult.nativeViewportRectChangeAgeMs,
    nativeBindMs: bindResult.nativeBindMs,
    nativeAttachViewMs: bindResult.nativeAttachViewMs,
    nativeShowHolderMs: bindResult.nativeShowHolderMs,
    nativeRetainedPreviewMs: bindResult.nativeRetainedPreviewMs,
    nativeSurfaceIdLookupMs: bindResult.nativeSurfaceIdLookupMs,
    nativeVisualPropertiesSyncMs: bindResult.nativeVisualPropertiesSyncMs,
    bindRoundTripMs: bindResult.bindRoundTripMs,
    frameSinkIdValid: Boolean(bindResult.frameSinkIdValid),
    localSurfaceIdValid: Boolean(bindResult.localSurfaceIdValid),
  })
}

type NativeContentViewProps = Omit<
  React.JSX.IntrinsicElements['contentview'],
  'ref' | 'webContents' | 'inputMode'
>

export interface ContentViewportHandle {
  readonly element: BoundContentViewElement | null
  focus: () => boolean
  isBoundTo: (webContentsId: number) => boolean
  syncViewportRect: () => boolean
}

export interface ContentViewportProps extends NativeContentViewProps {
  hostId: string
  webContents: WebContentsLike
  allowchromehistory?: string
  allowchromesettings?: string
  allowchromewebui?: string
  browserLogo?: string
  browserName?: string
  inputMode?: React.JSX.IntrinsicElements['contentview']['inputMode']
  useragent?: string
  onBound?: (element: BoundContentViewElement, webContents: WebContentsLike) => void
  onBoundReady?: (element: BoundContentViewElement, webContents: WebContentsLike) => void
  onBindError?: (error: unknown) => void
  onGuestFocus?: (element: BoundContentViewElement, webContents: WebContentsLike) => void
  bindDelayMs?: number
  onNativeRetainedPreviewHidden?: (
    detail: ContentViewRetainedPreviewHiddenDetail,
    element: BoundContentViewElement,
    webContents: WebContentsLike,
  ) => void
}

type ContentViewNativeAttributes = NativeContentViewProps & {
  browserlogo?: string
  browsername?: string
}

const ContentViewport = forwardRef<ContentViewportHandle, ContentViewportProps>(
  function ContentViewport(
    {
      webContents,
      hostId,
      onBound,
      onBoundReady,
      onBindError,
      onGuestFocus,
      onNativeRetainedPreviewHidden,
      bindDelayMs = 0,
      browserLogo = RADIUS_CONTENTVIEW_BRANDING.browserLogo,
      browserName = RADIUS_CONTENTVIEW_BRANDING.browserName,
      inputMode,
      style,
      ...rest
    },
    forwardedRef,
  ) {
    const elementRef = useRef<BoundContentViewElement | null>(null)
    const hostOwnerRef = useRef<object | null>(null)
    if (!hostOwnerRef.current) hostOwnerRef.current = {}
    const hostOwner = hostOwnerRef.current
    const onBoundRef = useRef(onBound)
    const onBoundReadyRef = useRef(onBoundReady)
    const onBindErrorRef = useRef(onBindError)
    const onGuestFocusRef = useRef(onGuestFocus)
    const onNativeRetainedPreviewHiddenRef = useRef(onNativeRetainedPreviewHidden)
    const [element, setElement] = useState<BoundContentViewElement | null>(null)

    onBoundRef.current = onBound
    onBoundReadyRef.current = onBoundReady
    onBindErrorRef.current = onBindError
    onGuestFocusRef.current = onGuestFocus
    onNativeRetainedPreviewHiddenRef.current = onNativeRetainedPreviewHidden

    const setElementRef = useCallback((value: ContentViewElement | null) => {
      if (elementRef.current === value) return
      elementRef.current = value as BoundContentViewElement | null
      setElement(elementRef.current)
    }, [])

    useImperativeHandle(forwardedRef, () => ({
      get element() {
        return rendererContentViewHostService.getElement(hostId, hostOwner)
      },
      focus: () => {
        const focused = rendererContentViewHostService.focus(
          hostId,
          hostOwner,
          webContents.id,
        )
        if (!focused) {
          logContentViewportDebug('imperative-focus:unavailable', {
            webContentsId: webContents.id,
            hasView: Boolean(rendererContentViewHostService.getElement(hostId, hostOwner)),
          }, 'H1')
          return false
        }
        logContentViewportDebug('imperative-focus:result', {
          focused,
          rect: rectForDebug(rendererContentViewHostService.getElement(hostId, hostOwner)),
          webContentsId: webContents.id,
        }, 'H1')
        return focused
      },
      isBoundTo: (webContentsId: number) => rendererContentViewHostService.isBoundTo(
        hostId,
        hostOwner,
        webContentsId,
      ),
      syncViewportRect: () => rendererContentViewHostService.syncViewportRect(
        hostId,
        hostOwner,
        webContents.id,
      ),
    }), [hostId, hostOwner, webContents.id])

    // React mounts the compatibility element, while the renderer-window host
    // service owns its native attachment and exact teardown lifetime.
    useLayoutEffect(() => {
      if (!element) return
      const release = rendererContentViewHostService.mount(hostId, hostOwner, element, {
        onBindError: (error) => onBindErrorRef.current?.(error),
      })
      return () => { release() }
    }, [element, hostId, hostOwner])

    useLayoutEffect(() => {
      if (!element || webContents.isDestroyed) return
      const release = rendererContentViewHostService.bind(
        {
          hostId,
          webContentsId: webContents.id,
        },
        hostOwner,
        {
          bindDelayMs,
          webContents,
          debug: logContentViewportDebug,
          onBindError: (error) => onBindErrorRef.current?.(error),
          onBound: (view, boundWebContents) => {
            onBoundRef.current?.(view, boundWebContents)
          },
          onBoundReady: (view, boundWebContents) => {
            recordContentViewBindDiagnostics(view, boundWebContents.id)
            onBoundReadyRef.current?.(view, boundWebContents)
          },
        },
      )
      return () => { release() }
    }, [bindDelayMs, element, hostId, hostOwner, webContents])

    useEffect(() => {
      if (!element || webContents.isDestroyed) return
      const handleRetainedPreviewHidden = (event: Event) => {
        const ev = event as CustomEvent<{
          webContentsId?: number
          elapsedMs?: number
          freshFrame?: boolean
          freshFrameSource?: string
          bindToFreshFrameMs?: number
          bindToFreshFrameActivationMs?: number
          freshFrameObserverLagMs?: number
          holderBoundToFreshFrameMs?: number
          metadataAfterActivationCountSinceBound?: number
          localSurfaceIdChangeCountSinceBound?: number
        }> & {
          webContentsId?: number
          elapsedMs?: number
          freshFrame?: boolean
          freshFrameSource?: string
          bindToFreshFrameMs?: number
          bindToFreshFrameActivationMs?: number
          freshFrameObserverLagMs?: number
          holderBoundToFreshFrameMs?: number
          metadataAfterActivationCountSinceBound?: number
          localSurfaceIdChangeCountSinceBound?: number
        }
        const eventWebContentsId = Number(ev.webContentsId ?? ev.detail?.webContentsId)
        if (Number.isFinite(eventWebContentsId) && eventWebContentsId !== webContents.id) return
        const elapsedMs = Number(ev.elapsedMs ?? ev.detail?.elapsedMs)
        const bindToFreshFrameMs = Number(ev.bindToFreshFrameMs ?? ev.detail?.bindToFreshFrameMs)
        const bindToFreshFrameActivationMs = Number(
          ev.bindToFreshFrameActivationMs ?? ev.detail?.bindToFreshFrameActivationMs,
        )
        const freshFrameObserverLagMs = Number(
          ev.freshFrameObserverLagMs ?? ev.detail?.freshFrameObserverLagMs,
        )
        const holderBoundToFreshFrameMs = Number(
          ev.holderBoundToFreshFrameMs ?? ev.detail?.holderBoundToFreshFrameMs,
        )
        const metadataAfterActivationCountSinceBound = Number(
          ev.metadataAfterActivationCountSinceBound
            ?? ev.detail?.metadataAfterActivationCountSinceBound,
        )
        const localSurfaceIdChangeCountSinceBound = Number(
          ev.localSurfaceIdChangeCountSinceBound
            ?? ev.detail?.localSurfaceIdChangeCountSinceBound,
        )
        const freshFrameSource = ev.freshFrameSource ?? ev.detail?.freshFrameSource
        const detail: ContentViewRetainedPreviewHiddenDetail = {
          webContentsId: webContents.id,
          elapsedMs: Number.isFinite(elapsedMs) ? elapsedMs : null,
          freshFrame: Boolean(ev.freshFrame ?? ev.detail?.freshFrame),
          freshFrameSource: typeof freshFrameSource === 'string' && freshFrameSource
            ? freshFrameSource
            : null,
          bindToFreshFrameMs: Number.isFinite(bindToFreshFrameMs) ? bindToFreshFrameMs : null,
          bindToFreshFrameActivationMs: Number.isFinite(bindToFreshFrameActivationMs)
            ? bindToFreshFrameActivationMs
            : null,
          freshFrameObserverLagMs: Number.isFinite(freshFrameObserverLagMs)
            ? freshFrameObserverLagMs
            : null,
          holderBoundToFreshFrameMs: Number.isFinite(holderBoundToFreshFrameMs)
            ? holderBoundToFreshFrameMs
            : null,
          metadataAfterActivationCountSinceBound: Number.isFinite(
            metadataAfterActivationCountSinceBound,
          )
            ? metadataAfterActivationCountSinceBound
            : null,
          localSurfaceIdChangeCountSinceBound: Number.isFinite(
            localSurfaceIdChangeCountSinceBound,
          )
            ? localSurfaceIdChangeCountSinceBound
            : null,
        }
        logContentViewportDebug('native-retained-preview-hidden', {
          webContentsId: detail.webContentsId,
          detail,
        })
        recordBenchmarkEvent('contentViewport.nativeRetainedPreview.hidden', {
          webContentsId: detail.webContentsId,
          elapsedMs: detail.elapsedMs,
          freshFrame: detail.freshFrame,
          freshFrameSource: detail.freshFrameSource,
          bindToFreshFrameMs: detail.bindToFreshFrameMs,
          bindToFreshFrameActivationMs: detail.bindToFreshFrameActivationMs,
          freshFrameObserverLagMs: detail.freshFrameObserverLagMs,
          holderBoundToFreshFrameMs: detail.holderBoundToFreshFrameMs,
          metadataAfterActivationCountSinceBound:
            detail.metadataAfterActivationCountSinceBound,
          localSurfaceIdChangeCountSinceBound: detail.localSurfaceIdChangeCountSinceBound,
        })
        onNativeRetainedPreviewHiddenRef.current?.(detail, element, webContents)
      }
      const handleBindDiagnostics = (event: Event) => {
        const ev = event as ContentViewBindDiagnosticsEvent
        const eventWebContentsId = Number(ev.webContentsId ?? ev.detail?.webContentsId)
        if (Number.isFinite(eventWebContentsId) && eventWebContentsId !== webContents.id) return
        const bindResult = ev.bindResult ?? ev.detail?.bindResult ?? null
        if (!bindResult) return
        logContentViewportDebug('native-bind-diagnostics-event', {
          webContentsId: webContents.id,
          bindResult,
        })
        recordBenchmarkEvent('contentViewport.bind.nativeDiagnostics', {
          webContentsId: webContents.id,
          previousWebContentsId: bindResult.previousWebContentsId,
          retainedFramePreviewAvailable: Boolean(bindResult.retainedFramePreviewAvailable),
          retainedFramePreviewShown: Boolean(bindResult.retainedFramePreviewShown),
          holderShouldShow: Boolean(bindResult.holderShouldShow),
          holderWasDiscarded: Boolean(bindResult.holderWasDiscarded),
          holderWasAlreadyContentVisible: Boolean(
            bindResult.holderWasAlreadyContentVisible,
          ),
          elementVisible: Boolean(bindResult.elementVisible),
          viewportRectAvailable: Boolean(bindResult.viewportRectAvailable),
          holderRecentTabWarm: Boolean(bindResult.holderRecentTabWarm),
          holderRecentTabWarmAgeMs: bindResult.holderRecentTabWarmAgeMs,
          holderRecentTabWarmStartCount: bindResult.holderRecentTabWarmStartCount,
          holderRecentTabWarmCancelCount: bindResult.holderRecentTabWarmCancelCount,
          holderRecentTabWarmFinishCount: bindResult.holderRecentTabWarmFinishCount,
          holderRecentTabWarmBlockedCount: bindResult.holderRecentTabWarmBlockedCount,
          holderRecentTabWarmEvictedCount: bindResult.holderRecentTabWarmEvictedCount,
          holderRecentTabWarmPolicyLimit: bindResult.holderRecentTabWarmPolicyLimit,
          holderRecentTabWarmActiveCount: bindResult.holderRecentTabWarmActiveCount,
          holderRecentTabWarmHoldDurationMs: bindResult.holderRecentTabWarmHoldDurationMs,
          nativeViewportRectSyncCountSinceLastBind:
            bindResult.nativeViewportRectSyncCountSinceLastBind,
          nativeDuplicateViewportRectSyncCountSinceLastBind:
            bindResult.nativeDuplicateViewportRectSyncCountSinceLastBind,
          nativeEmptyViewportRectSyncCountSinceLastBind:
            bindResult.nativeEmptyViewportRectSyncCountSinceLastBind,
          nativeViewportVisibilitySyncCountSinceLastBind:
            bindResult.nativeViewportVisibilitySyncCountSinceLastBind,
          nativeDuplicateViewportVisibilitySyncCountSinceLastBind:
            bindResult.nativeDuplicateViewportVisibilitySyncCountSinceLastBind,
          nativeViewportRectWidth: bindResult.nativeViewportRectWidth,
          nativeViewportRectHeight: bindResult.nativeViewportRectHeight,
          nativeViewportRectEmpty: Boolean(bindResult.nativeViewportRectEmpty),
          nativeVisualPropertiesSyncRequested: Boolean(
            bindResult.nativeVisualPropertiesSyncRequested,
          ),
          nativeViewportRectAgeMs: bindResult.nativeViewportRectAgeMs,
          nativeViewportRectChangeAgeMs: bindResult.nativeViewportRectChangeAgeMs,
          nativeBindMs: bindResult.nativeBindMs,
          nativeAttachViewMs: bindResult.nativeAttachViewMs,
          nativeShowHolderMs: bindResult.nativeShowHolderMs,
          nativeRetainedPreviewMs: bindResult.nativeRetainedPreviewMs,
          nativeSurfaceIdLookupMs: bindResult.nativeSurfaceIdLookupMs,
          nativeVisualPropertiesSyncMs: bindResult.nativeVisualPropertiesSyncMs,
          bindRoundTripMs: bindResult.bindRoundTripMs,
          frameSinkIdValid: Boolean(bindResult.frameSinkIdValid),
          localSurfaceIdValid: Boolean(bindResult.localSurfaceIdValid),
        })
      }
      element.addEventListener('retained-frame-preview-hidden', handleRetainedPreviewHidden)
      element.addEventListener('webcontents-binddiagnostics', handleBindDiagnostics)
      return () => {
        element.removeEventListener('retained-frame-preview-hidden', handleRetainedPreviewHidden)
        element.removeEventListener('webcontents-binddiagnostics', handleBindDiagnostics)
      }
    }, [element, webContents])

    useEffect(() => {
      if (!element || webContents.isDestroyed) return
      const handleGuestFocusChange = (event: Event) => {
        // The native `guest-focus` event surfaces the originating
        // contents id either as a direct property on the event (older
        // builds) or as `detail.webContentsId` on a CustomEvent (newer
        // builds). Tolerate both shapes during the migration.
        const ev = event as CustomEvent<{ webContentsId?: number }> & {
          webContentsId?: number
        }
        const eventWebContentsId = Number(ev.webContentsId ?? ev.detail?.webContentsId)
        if (Number.isFinite(eventWebContentsId) && eventWebContentsId !== webContents.id) return
        logContentViewportDebug(`native-${event.type}`, {
          eventWebContentsId: Number.isFinite(eventWebContentsId) ? eventWebContentsId : null,
          rect: rectForDebug(element),
          webContentsId: webContents.id,
          webContentsUrl: (webContents as { url?: string }).url ?? null,
        }, event.type === 'guest-blur' ? 'H2' : 'H2')
        recordBenchmarkEvent('[CV][H2][H3] contentViewport.guestFocus', {
          eventWebContentsId: Number.isFinite(eventWebContentsId) ? eventWebContentsId : null,
          webContentsId: webContents.id,
        })
        if (event.type === 'guest-focus') onGuestFocusRef.current?.(element, webContents)
      }
      element.addEventListener('guest-focus', handleGuestFocusChange)
      element.addEventListener('guest-blur', handleGuestFocusChange)
      return () => {
        element.removeEventListener('guest-focus', handleGuestFocusChange)
        element.removeEventListener('guest-blur', handleGuestFocusChange)
      }
    }, [element, webContents])

    useEffect(() => {
      if (!element || webContents.isDestroyed) return
      const logElementFocusEvent = (event: Event) => {
        logContentViewportDebug(`element-${event.type}`, {
          rect: rectForDebug(element),
          target: summarizeElementForFocusDebug(event.target as Element | null),
          webContentsId: webContents.id,
          webContentsUrl: (webContents as { url?: string }).url ?? null,
        }, 'H1')
      }
      const handleNavigationEvent = (event: Event) => {
        const ev = event as CustomEvent<{ url?: string }> & { url?: string }
        recordBenchmarkEvent(`contentViewport.navigation.${event.type}`, {
          eventUrl: ev.url ?? ev.detail?.url ?? null,
          loading: Boolean((webContents as { loading?: boolean }).loading),
          loadProgress: (webContents as { loadProgress?: number }).loadProgress ?? null,
          webContentsId: webContents.id,
          webContentsUrl: (webContents as { url?: string }).url ?? null,
        })
        logContentViewportDebug(`navigation-${event.type}`, {
          eventUrl: ev.url ?? ev.detail?.url ?? null,
          webContentsId: webContents.id,
          webContentsUrl: (webContents as { url?: string }).url ?? null,
        }, 'H4')
      }
      const handleGuestConsoleMessage = (event: Event) => {
        const ev = event as CustomEvent<{
          level?: number
          line?: number
          message?: string
          sourceId?: string
        }> & {
          level?: number
          line?: number
          message?: string
          sourceId?: string
        }
        const message = ev.message ?? ev.detail?.message ?? ''
        if (!message.includes('[CV][H4]')) return
        logContentViewportDebug('guest-console-message', {
          level: ev.level ?? ev.detail?.level ?? null,
          line: ev.line ?? ev.detail?.line ?? null,
          message,
          sourceId: ev.sourceId ?? ev.detail?.sourceId ?? null,
          webContentsId: webContents.id,
          webContentsUrl: (webContents as { url?: string }).url ?? null,
        }, 'H4')
      }
      element.addEventListener('focus', logElementFocusEvent, true)
      element.addEventListener('blur', logElementFocusEvent, true)
      element.addEventListener('focusin', logElementFocusEvent, true)
      element.addEventListener('focusout', logElementFocusEvent, true)
      element.addEventListener('dom-ready', handleNavigationEvent)
      element.addEventListener('did-navigate', handleNavigationEvent)
      element.addEventListener('did-navigate-in-page', handleNavigationEvent)
      element.addEventListener('did-finish-load', handleNavigationEvent)
      element.addEventListener('console-message', handleGuestConsoleMessage)
      logContentViewportDebug('guest-page-probe:disabled', {
        reason: 'executeJavaScript can DCHECK before the guest renderer remote is bound',
        webContentsId: webContents.id,
        webContentsUrl: (webContents as { url?: string }).url ?? null,
      }, 'H4')
      return () => {
        element.removeEventListener('focus', logElementFocusEvent, true)
        element.removeEventListener('blur', logElementFocusEvent, true)
        element.removeEventListener('focusin', logElementFocusEvent, true)
        element.removeEventListener('focusout', logElementFocusEvent, true)
        element.removeEventListener('dom-ready', handleNavigationEvent)
        element.removeEventListener('did-navigate', handleNavigationEvent)
        element.removeEventListener('did-navigate-in-page', handleNavigationEvent)
        element.removeEventListener('did-finish-load', handleNavigationEvent)
        element.removeEventListener('console-message', handleGuestConsoleMessage)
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
        // The page cannot distinguish a CDP-injected key (browser harness) from
        // a user keystroke; main announces harness input per target tab, and a
        // forwarded shortcut inside that hold is the agent's, not the user's.
        if (isSyntheticInputActiveFor(webContents.id)) {
          logShortcutDebug('contentview.keybinding-event.synthetic-suppressed', {
            webContentsId: webContents.id,
            accelerator: payload.accelerator,
            defaultPrevented: Boolean(payload.defaultPrevented),
          })
          return
        }
        if (shouldLogShortcutAcceleratorDebug(payload.accelerator)) {
          logShortcutDebug('contentview.keybinding-event', {
            webContentsId: webContents.id,
            accelerator: payload.accelerator,
            defaultPrevented: Boolean(payload.defaultPrevented),
          })
        }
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
      webContents.addEventListener?.('ipc-message', handleIpcMessage)
      return () => {
        element.removeEventListener('ipc-message', handleIpcMessage)
        webContents.removeEventListener?.('ipc-message', handleIpcMessage)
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
        data-native-content-host-id={hostId}
        data-native-web-contents-id={webContents.id}
        webcontents-only=""
        firstmousebehavior="focus-and-forward"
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
