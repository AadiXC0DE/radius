import * as React from 'react'
import { Cloud, LoaderCircle, Maximize2, Minimize2, MousePointerClick, RotateCw, X } from 'lucide-react'

import { RADIUS_INTERACTION_DURATION_MS } from '@shared/ui-motion'
import {
  PIP_DEFAULT_WIDTH_PX,
  PIP_DRAG_THRESHOLD_PX,
  PIP_LARGE_WIDTH_PX,
  PIP_LEAD_SPRING,
  PIP_VELOCITY_WINDOW_MS,
  clampPipWidth,
  interiorCorner,
  isPipCorner,
  pipOrigin,
  projectedPipCorner,
  releaseVelocity,
  resizedPipWidth,
  type PipCorner,
  type PipPoint,
  type PipSize,
  type PipSample,
} from '@renderer/features/browser-harness/agent-browser-pip-geometry'

import {
  encodeKeyEvent,
  encodePointerButton,
  encodePointerMove,
  encodeReleaseAll,
  encodeSpotlightShortcut,
  encodeWheelScroll,
  modifierMask,
  normalizedVideoPoint,
} from './cloud-vm-input'
import { useCloudVmSession } from './cloud-vm-store'
import {
  connectCloudVmWebRtc,
  type CloudVmConnectionState,
  type CloudVmStreamStats,
  type CloudVmWebRtcHandle,
} from './cloud-vm-webrtc'

const PLACEMENT_STORAGE_KEY = 'radius.cloudVmPip.placement'
const TILE_SHADOW = '0 6px 20px rgba(0,0,0,0.18)'
const TILE_SHADOW_LIFTED = '0 14px 34px rgba(0,0,0,0.28)'
const TILE_RADIUS_PX = 10
const APPEAR_MS = 280
const GLASS_ISLAND = 'bg-black/62 text-white shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.18),0_8px_24px_rgba(0,0,0,0.32)] backdrop-blur-md'
const GLASS_ICON = 'bg-black/48 text-white shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.18)] backdrop-blur-md'

type Placement = { corner: PipCorner; width: number }
type Gesture =
  | { kind: 'drag'; pointerId: number; start: PipPoint; origin: PipPoint; moved: boolean }
  | { kind: 'resize'; pointerId: number; start: PipPoint; startWidth: number }

function readPlacement(): Placement {
  const fallback: Placement = { corner: 'bottom-right', width: PIP_DEFAULT_WIDTH_PX }
  try {
    const raw = window.localStorage.getItem(PLACEMENT_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Placement>
    return {
      corner: isPipCorner(parsed.corner) ? parsed.corner : fallback.corner,
      width: typeof parsed.width === 'number' && Number.isFinite(parsed.width) ? parsed.width : fallback.width,
    }
  } catch {
    return fallback
  }
}

function writePlacement(placement: Placement): void {
  try {
    window.localStorage.setItem(PLACEMENT_STORAGE_KEY, JSON.stringify(placement))
  } catch {
    // Ignore storage unavailability.
  }
}

/**
 * Live WebRTC Cloud Mac viewer mounted in the chat transcript overlay alongside
 * `AgentBrowserPip`. Mirrors Codex Desktop's Computer Use PiP & Takeover UX:
 *
 * - Compact corner-snapping PiP (`mode === 'pip'`) with live 60 fps `<video>`,
 *   spring snap, resize handle, and a dark glass visor island with `Take over`.
 * - Expanded interactive Takeover stage (`mode === 'takeover'`) inside the chat
 *   with mouse/scroll/keyboard control (`controlling` vs `observing`), active
 *   control ring, `Return control`, and `Minimize` back to PiP without dropping
 *   the WebRTC connection.
 */
export function CloudVmPip({ conversationId }: { conversationId: string | null | undefined }) {
  const session = useCloudVmSession(conversationId)
  const layerRef = React.useRef<HTMLDivElement | null>(null)
  const viewerRef = React.useRef<HTMLDivElement | null>(null)
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const rtcRef = React.useRef<CloudVmWebRtcHandle | null>(null)
  const samplesRef = React.useRef<PipSample[]>([])
  const heldPointerRef = React.useRef<{ pointerId: number; button: number } | null>(null)

  const [layer, setLayer] = React.useState<PipSize>({ width: 0, height: 0 })
  const [placement, setPlacement] = React.useState<Placement>(readPlacement)
  const [gesture, setGesture] = React.useState<Gesture | null>(null)
  const [dragOrigin, setDragOrigin] = React.useState<PipPoint | null>(null)
  const [liveWidth, setLiveWidth] = React.useState<number | null>(null)
  const [mode, setMode] = React.useState<'pip' | 'takeover'>('pip')
  const [controlling, setControlling] = React.useState(false)
  const [hudRevealed, setHudRevealed] = React.useState(false)
  const [hidden, setHidden] = React.useState(false)
  const [connectAttempt, setConnectAttempt] = React.useState(0)
  const [readyVmKey, setReadyVmKey] = React.useState<string | null>(null)
  const [connState, setConnState] = React.useState<CloudVmConnectionState>('connecting')
  const [connError, setConnError] = React.useState<string | null>(null)
  const [hasFirstFrame, setHasFirstFrame] = React.useState(false)
  const [springReady, setSpringReady] = React.useState(false)
  const [stats, setStats] = React.useState<CloudVmStreamStats>({
    fps: null,
    rttMs: null,
    width: 1280,
    height: 800,
    dataChannelOpen: false,
  })

  const hasSession = session !== null
  React.useLayoutEffect(() => {
    const el = layerRef.current
    if (!hasSession || !el || typeof ResizeObserver === 'undefined') return undefined
    const update = () => setLayer({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasSession, hidden])

  // Wait for hosted macOS Dock & Finder (`desktopReady`) on cold boots so the viewer
  // shows a clean "Starting macOS…" state instead of the pre-loginwindow backdrop.
  // Keying readiness by `${activeVmId}:${connectAttempt}` guarantees each new VM
  // starts in the waiting state before WebRTC connects.
  const activeVmId = session && !hidden ? session.vmId : null
  const currentVmKey = activeVmId ? `${activeVmId}:${connectAttempt}` : null
  const hasHealthApi = Boolean(window.browserShell?.cloudVms?.getHealth)
  const desktopReady = !hasHealthApi || (currentVmKey !== null && readyVmKey === currentVmKey)

  React.useEffect(() => {
    const api = window.browserShell?.cloudVms
    if (!activeVmId || !currentVmKey || !api?.getHealth) {
      return undefined
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const deadline = Date.now() + 65_000

    const poll = async () => {
      try {
        const health = await api.getHealth(activeVmId)
        if (cancelled) return
        if (health.desktopReady || Date.now() >= deadline) {
          setReadyVmKey(currentVmKey)
          return
        }
      } catch {
        if (cancelled) return
        // Fall through to WebRTC connect if health RPC is unavailable.
        setReadyVmKey(currentVmKey)
        return
      }
      timer = setTimeout(() => { void poll() }, 2_500)
    }

    void poll()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [activeVmId, currentVmKey])

  // Establish ONE persistent WebRTC connection per attached VM once the desktop is ready;
  // switching between PiP and Takeover keeps the same `<video>` and peer alive.
  React.useEffect(() => {
    const videoEl = videoRef.current
    if (!activeVmId || !videoEl || !desktopReady) {
      setHasFirstFrame(false)
      return undefined
    }
    setConnState('connecting')
    setConnError(null)
    setHasFirstFrame(false)
    let cancelled = false
    const markFrame = () => {
      if (!cancelled && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        setHasFirstFrame(true)
      }
    }
    const videoWithRvfc = videoEl as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number
      cancelVideoFrameCallback?: (id: number) => void
    }
    let rvfcId: number | null = null
    const cancelRvfc = () => {
      if (rvfcId !== null) {
        videoWithRvfc.cancelVideoFrameCallback?.(rvfcId)
        rvfcId = null
      }
    }
    const scheduleRvfc = () => {
      if (cancelled || rvfcId !== null) return
      if (typeof videoWithRvfc.requestVideoFrameCallback === 'function') {
        rvfcId = videoWithRvfc.requestVideoFrameCallback(() => {
          rvfcId = null
          if (cancelled) return
          if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
            setHasFirstFrame(true)
          } else {
            scheduleRvfc()
          }
        })
      }
    }
    const onLoadedData = () => {
      markFrame()
      if (!cancelled && (videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0)) {
        scheduleRvfc()
      }
    }
    videoEl.addEventListener('loadeddata', onLoadedData)
    videoEl.addEventListener('playing', onLoadedData)
    scheduleRvfc()
    const handle = connectCloudVmWebRtc({
      vmId: activeVmId,
      videoElement: videoEl,
      onStateChange: (nextState, err) => {
        setConnState(nextState)
        if (err) setConnError(err)
        if (nextState === 'failed' || nextState === 'disconnected') {
          cancelRvfc()
          setHasFirstFrame(false)
        } else if (nextState === 'connected') {
          if (typeof videoWithRvfc.requestVideoFrameCallback === 'function') {
            scheduleRvfc()
          } else {
            markFrame()
          }
        }
      },
      onStats: (nextStats) => setStats(nextStats),
    })
    rtcRef.current = handle
    return () => {
      cancelled = true
      videoEl.removeEventListener('loadeddata', onLoadedData)
      videoEl.removeEventListener('playing', onLoadedData)
      cancelRvfc()
      rtcRef.current = null
      handle.close()
    }
  }, [activeVmId, connectAttempt, desktopReady])

  const hasMeasuredLayer = layer.width > 0 && layer.height > 0
  const showLivePip = hasFirstFrame && hasMeasuredLayer && connState === 'connected'

  // Enable spring transitions only AFTER the PiP has painted once at its resting corner
  // so it never flies across the screen from (0, 0) on initial appearance.
  React.useEffect(() => {
    if (!showLivePip) {
      setSpringReady(false)
      return undefined
    }
    let raf2: number | null = null
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setSpringReady(true))
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2 !== null) cancelAnimationFrame(raf2)
    }
  }, [showLivePip])

  const sendSpotlightToVm = React.useCallback(() => {
    for (const msg of encodeSpotlightShortcut()) {
      rtcRef.current?.sendInput(msg)
    }
    setHudRevealed(false)
    videoRef.current?.focus()
  }, [])

  // Capture ALL keyboard input and suspend Radius global/menu shortcuts while
  // actively controlling the Cloud Mac in Takeover mode so shortcuts and typing
  // route to the VM instead of the chat composer or local Radius shell.
  const isCapturingKeyboard = mode === 'takeover' && controlling && !hidden && session !== null
  React.useEffect(() => {
    const cloudVms = window.browserShell?.cloudVms
    if (!isCapturingKeyboard) {
      heldPointerRef.current = null
      rtcRef.current?.sendInput(encodeReleaseAll())
      void cloudVms?.setKeyboardCapture?.(false).catch(() => {})
      return undefined
    }

    const focusVmSurface = () => {
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== videoRef.current) {
        active.blur()
      }
      videoRef.current?.focus({ preventScroll: true })
    }
    focusVmSurface()
    void cloudVms?.setKeyboardCapture?.(true).catch(() => {})

    const isOutsideViewer = (target: EventTarget | null): boolean =>
      Boolean(target instanceof Node && viewerRef.current && !viewerRef.current.contains(target))

    const releaseForExternalFocus = () => {
      setControlling(false)
      setHudRevealed(false)
      rtcRef.current?.sendInput(encodeReleaseAll())
      void cloudVms?.setKeyboardCapture?.(false).catch(() => {})
    }

    const onFocusIn = (event: FocusEvent) => {
      if (isOutsideViewer(event.target)) {
        releaseForExternalFocus()
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      // If focus has moved outside the VM viewer (e.g. user clicked the chat composer),
      // immediately release control and let the keystroke reach its real target.
      if (isOutsideViewer(event.target) || isOutsideViewer(document.activeElement)) {
        releaseForExternalFocus()
        return
      }
      if (event.key === 'Escape' && event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        setControlling(false)
        setHudRevealed(false)
        return
      }
      // Host macOS WindowServer steals physical Cmd+Space for local Spotlight before
      // Electron sees it; Option+Space opens Spotlight inside the Cloud Mac instead.
      if (event.code === 'Space' && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        if (!event.repeat) sendSpotlightToVm()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      rtcRef.current?.sendInput(encodeKeyEvent(event.code, true, modifierMask(event)))
    }

    const onKeyUp = (event: KeyboardEvent) => {
      if (isOutsideViewer(event.target) || isOutsideViewer(document.activeElement)) {
        releaseForExternalFocus()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (event.code === 'Space' && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        return
      }
      rtcRef.current?.sendInput(encodeKeyEvent(event.code, false, modifierMask(event)))
    }

    const onKeyPress = (event: KeyboardEvent) => {
      if (isOutsideViewer(event.target) || isOutsideViewer(document.activeElement)) {
        releaseForExternalFocus()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
    }

    const release = () => {
      rtcRef.current?.sendInput(encodeReleaseAll())
      void cloudVms?.setKeyboardCapture?.(false).catch(() => {})
    }
    const reacquire = () => {
      if (document.hidden) return
      focusVmSurface()
      void cloudVms?.setKeyboardCapture?.(true).catch(() => {})
    }
    const onVisibility = () => {
      if (document.hidden) release()
      else reacquire()
    }

    window.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('keypress', onKeyPress, true)
    window.addEventListener('blur', release)
    window.addEventListener('focus', reacquire)
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('keypress', onKeyPress, true)
      window.removeEventListener('blur', release)
      window.removeEventListener('focus', reacquire)
      window.removeEventListener('pagehide', release)
      document.removeEventListener('visibilitychange', onVisibility)
      release()
    }
  }, [isCapturingKeyboard, sendSpotlightToVm])

  const commitPlacement = React.useCallback((next: Placement) => {
    setPlacement(next)
    writePlacement(next)
  }, [])

  const enterTakeover = React.useCallback(() => {
    setMode('takeover')
    setControlling(true)
    setHudRevealed(false)
    requestAnimationFrame(() => videoRef.current?.focus({ preventScroll: true }))
  }, [])

  const returnToPip = React.useCallback(() => {
    setControlling(false)
    setHudRevealed(false)
    setMode('pip')
  }, [])

  const toggleControl = React.useCallback(() => {
    setControlling((prev) => {
      const next = !prev
      setHudRevealed(false)
      if (next) requestAnimationFrame(() => videoRef.current?.focus({ preventScroll: true }))
      return next
    })
  }, [])

  if (!session) {
    return null
  }

  if (hidden) {
    const displayVmName = session.vmName.replace(/\s+\([0-9a-f]{4}\)$/iu, '')
    return (
      <div ref={layerRef} className="pointer-events-none absolute inset-0" data-cloud-vm-pip-layer="">
        <button
          type="button"
          data-cloud-vm-restore=""
          onClick={() => setHidden(false)}
          className={`pointer-events-auto absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-transform duration-[var(--interaction-duration,80ms)] hover:scale-[1.02] ${GLASS_ISLAND}`}
        >
          <Cloud className="h-3.5 w-3.5 text-white/80" strokeWidth={2} aria-hidden />
          <span>Show {displayVmName}</span>
        </button>
      </div>
    )
  }

  const displayVmName = session.vmName.replace(/\s+\([0-9a-f]{4}\)$/iu, '')
  const aspect = stats.width > 0 && stats.height > 0 ? stats.height / stats.width : 10 / 16
  const width = clampPipWidth(liveWidth ?? placement.width, layer, aspect)
  const pipSize: PipSize = { width, height: Math.round(width * aspect) }
  const restingOrigin = pipOrigin(placement.corner, layer, pipSize)
  const origin = dragOrigin ?? restingOrigin
  const expandedPip = width >= PIP_LARGE_WIDTH_PX - 1
  const handleCorner = interiorCorner(placement.corner)
  const dragging = gesture?.kind === 'drag' && gesture.moved
  const springing = springReady && gesture === null
  const leadSpring = `${PIP_LEAD_SPRING.durationMs}ms ${PIP_LEAD_SPRING.easing}`
  const quick = `${RADIUS_INTERACTION_DURATION_MS}ms ease-out`

  const onPipPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'pip' || event.button !== 0 || (event.target as HTMLElement).closest('[data-pip-control]')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    samplesRef.current = [{ x: event.clientX, y: event.clientY, t: event.timeStamp }]
    setGesture({ kind: 'drag', pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin, moved: false })
  }

  const onResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'pip' || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setGesture({ kind: 'resize', pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, startWidth: width })
  }

  const onPipPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const delta = { x: event.clientX - gesture.start.x, y: event.clientY - gesture.start.y }
    if (gesture.kind === 'resize') {
      setLiveWidth(clampPipWidth(resizedPipWidth(placement.corner, gesture.startWidth, delta, aspect), layer, aspect))
      return
    }
    const samples = samplesRef.current
    samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp })
    while (samples.length > 2 && event.timeStamp - samples[0].t > PIP_VELOCITY_WINDOW_MS * 2) samples.shift()
    if (!gesture.moved && Math.hypot(delta.x, delta.y) < PIP_DRAG_THRESHOLD_PX) return
    if (!gesture.moved) setGesture({ ...gesture, moved: true })
    const maxX = Math.max(0, layer.width - pipSize.width)
    const maxY = Math.max(0, layer.height - pipSize.height)
    const rubber = (value: number, max: number) => (value < 0 ? value / 3 : value > max ? max + (value - max) / 3 : value)
    setDragOrigin({ x: rubber(gesture.origin.x + delta.x, maxX), y: rubber(gesture.origin.y + delta.y, maxY) })
  }

  const onPipPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return
    if (gesture.kind === 'resize') {
      if (liveWidth !== null) commitPlacement({ ...placement, width: liveWidth })
      setLiveWidth(null)
    } else if (gesture.moved && dragOrigin) {
      if (event.type === 'pointerup') samplesRef.current.push({ x: event.clientX, y: event.clientY, t: event.timeStamp })
      const velocity = event.type === 'pointerup' ? releaseVelocity(samplesRef.current) : { x: 0, y: 0 }
      commitPlacement({ ...placement, corner: projectedPipCorner(dragOrigin, velocity, pipSize, layer) })
    } else if (event.type === 'pointerup') {
      enterTakeover()
    }
    samplesRef.current = []
    setDragOrigin(null)
    setGesture(null)
  }

  const videoPointOf = (event: { clientX: number; clientY: number }) => {
    const el = videoRef.current
    if (!el) return { x: 0, y: 0 }
    return normalizedVideoPoint(event.clientX, event.clientY, el.getBoundingClientRect(), el.videoWidth, el.videoHeight)
  }

  const onVideoPointerMove = (event: React.PointerEvent<HTMLVideoElement>) => {
    if (mode !== 'takeover' || !controlling) return
    const pt = videoPointOf(event)
    rtcRef.current?.sendInput(encodePointerMove(pt.x, pt.y, modifierMask(event)))
  }

  const onVideoPointerDown = (event: React.PointerEvent<HTMLVideoElement>) => {
    if (mode !== 'takeover') return
    setHudRevealed(false)
    if (document.activeElement instanceof HTMLElement && document.activeElement !== event.currentTarget) {
      document.activeElement.blur()
    }
    if (!controlling) {
      setControlling(true)
      event.currentTarget.focus({ preventScroll: true })
      return
    }
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Ignore synthetic events without an active pointer.
    }
    heldPointerRef.current = { pointerId: event.pointerId, button: event.button }
    const pt = videoPointOf(event)
    const mods = modifierMask(event)
    // Always position the guest pointer immediately before button-down so macOS
    // WindowServer / XnuInput never ignores a click without preceding motion.
    rtcRef.current?.sendInput(encodePointerMove(pt.x, pt.y, mods))
    rtcRef.current?.sendInput(encodePointerButton(pt.x, pt.y, event.button, true, mods))
  }

  const releaseCapturedPointer = (event: React.PointerEvent<HTMLVideoElement>, sendPoint: boolean) => {
    const held = heldPointerRef.current
    if (!held || held.pointerId !== event.pointerId) return
    heldPointerRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        // Already released.
      }
    }
    if (sendPoint) {
      const pt = videoPointOf(event)
      rtcRef.current?.sendInput(encodePointerButton(pt.x, pt.y, held.button, false, modifierMask(event)))
    } else {
      rtcRef.current?.sendInput(encodeReleaseAll())
    }
  }

  const onVideoPointerUp = (event: React.PointerEvent<HTMLVideoElement>) => {
    if (mode !== 'takeover' || !controlling) return
    event.preventDefault()
    releaseCapturedPointer(event, true)
  }

  const onVideoPointerCancel = (event: React.PointerEvent<HTMLVideoElement>) => {
    releaseCapturedPointer(event, false)
  }

  const onVideoWheel = (event: React.WheelEvent<HTMLVideoElement>) => {
    if (mode !== 'takeover' || !controlling) return
    event.preventDefault()
    rtcRef.current?.sendInput(encodeWheelScroll(event.deltaX, event.deltaY, modifierMask(event)))
  }

  const isTakeover = mode === 'takeover'
  const isBootingOrConnecting = !desktopReady || connState !== 'connected' || !hasFirstFrame
  const connectionMessage = !desktopReady
    ? 'Starting macOS…'
    : connState === 'failed'
      ? (connError || 'Disconnected')
      : connState === 'disconnected'
        ? 'Disconnected'
        : 'Connecting…'
  const visorLabel = isBootingOrConnecting
    ? connectionMessage
    : isTakeover
      ? controlling
        ? stats.dataChannelOpen
          ? 'You’re in control'
          : 'Connecting input…'
        : `Watching ${displayVmName}`
      : displayVmName

  const cornerPillPositionClass =
    placement.corner === 'top-left'
      ? 'left-3 top-3'
      : placement.corner === 'top-right'
        ? 'right-3 top-3'
        : placement.corner === 'bottom-left'
          ? 'bottom-3 left-3'
          : 'bottom-3 right-3'

  const hidePipCardUntilReady = !isTakeover && !showLivePip

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0" data-cloud-vm-pip-layer="" data-mode={mode}>
      {/* Compact status pill in the resting corner while macOS boots and the first video frame decodes */}
      {hidePipCardUntilReady ? (
        <div
          data-cloud-vm-boot-pill=""
          className={`pointer-events-auto absolute ${cornerPillPositionClass} z-20 flex items-center gap-2 rounded-full py-1.5 pl-3 pr-2 text-xs ${GLASS_ISLAND}`}
        >
          {connState === 'failed' || connState === 'disconnected' ? (
            <Cloud className="h-3.5 w-3.5 shrink-0 text-white/75" strokeWidth={1.9} aria-hidden />
          ) : (
            <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-white/80" strokeWidth={2} aria-hidden />
          )}
          <span className="font-medium text-white/95">{displayVmName}</span>
          <span className="text-white/60">·</span>
          <span className="text-white/75">{connectionMessage}</span>
          {connState === 'failed' || connState === 'disconnected' ? (
            <button
              type="button"
              onClick={() => setConnectAttempt((n) => n + 1)}
              className="ml-0.5 flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/25"
            >
              <RotateCw className="h-3 w-3" strokeWidth={2.2} aria-hidden />
              <span>Retry</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setHidden(true)}
            aria-label="Hide Cloud Mac status"
            className="flex h-5 w-5 items-center justify-center rounded-full text-white/65 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/15 hover:text-white"
          >
            <X className="h-3 w-3" strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      ) : null}

      {/* Soft backdrop scrim only in expanded Takeover mode */}
      {isTakeover ? (
        <div
          aria-hidden
          className="pointer-events-auto absolute inset-0 bg-black/42 backdrop-blur-[2px] transition-opacity"
          style={{ transitionDuration: `${APPEAR_MS}ms` }}
          onClick={returnToPip}
        />
      ) : null}

      <div
        ref={viewerRef}
        role="group"
        aria-label={`Cloud Mac live stream: ${displayVmName}`}
        aria-hidden={hidePipCardUntilReady || undefined}
        data-cloud-vm-pip=""
        data-corner={placement.corner}
        data-controlling={controlling ? 'true' : 'false'}
        className={`group absolute select-none overflow-hidden bg-neutral-950 outline-none motion-reduce:!transition-none ${
          hidePipCardUntilReady ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100'
        } ${
          isTakeover
            ? controlling
              ? 'inset-4 rounded-xl ring-2 ring-blue-500/80'
              : 'inset-4 rounded-xl ring-1 ring-white/15'
            : 'left-0 top-0'
        }`}
        style={isTakeover
          ? {
              boxShadow: controlling
                ? '0 0 0 2px rgba(59,130,246,0.85), 0 24px 64px rgba(0,0,0,0.48)'
                : '0 0 0 1px rgba(255,255,255,0.16), 0 24px 64px rgba(0,0,0,0.48)',
              transition: `all ${APPEAR_MS}ms cubic-bezier(0.2, 0, 0, 1)`,
            }
          : {
              borderRadius: TILE_RADIUS_PX,
              transform: hasMeasuredLayer
                ? `translate3d(${origin.x}px, ${origin.y}px, 0) scale(${dragging ? 1.025 : 1})`
                : undefined,
              transformOrigin: placement.corner.replace('-', ' '),
              width: pipSize.width,
              height: pipSize.height,
              cursor: dragging ? 'grabbing' : 'pointer',
              boxShadow: dragging ? TILE_SHADOW_LIFTED : TILE_SHADOW,
              transition: springing
                ? `transform ${leadSpring}, width ${leadSpring}, height ${leadSpring}, box-shadow ${quick}, opacity 180ms ease-out`
                : 'opacity 180ms ease-out',
            }}
        onPointerDown={onPipPointerDown}
        onPointerMove={onPipPointerMove}
        onPointerUp={onPipPointerUp}
        onPointerCancel={onPipPointerUp}
      >
        {/* Single persistent WebRTC video element shared across PiP and Takeover */}
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          tabIndex={isTakeover ? 0 : -1}
          className={`block h-full w-full bg-neutral-950 outline-none ${isTakeover ? 'object-contain' : 'object-cover object-top'}`}
          style={{ cursor: isTakeover ? (controlling ? 'default' : 'pointer') : undefined }}
          onPointerMove={onVideoPointerMove}
          onPointerDown={onVideoPointerDown}
          onPointerUp={onVideoPointerUp}
          onPointerCancel={onVideoPointerCancel}
          onLostPointerCapture={onVideoPointerCancel}
          onContextMenu={(e) => { if (isTakeover && controlling) e.preventDefault() }}
          onWheel={onVideoWheel}
        />

        {/* Subtle connecting/offline placeholder (shown only in Takeover if stream drops) */}
        {isTakeover && isBootingOrConnecting ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-neutral-950/70 text-white/85">
            <Cloud className="h-6 w-6 text-white/70" strokeWidth={1.75} aria-hidden />
            <span className="text-xs font-medium">{displayVmName}</span>
            <span className="text-[11px] text-white/55">{connectionMessage}</span>
            {connState === 'failed' || connState === 'disconnected' ? (
              <button
                type="button"
                data-pip-control=""
                onClick={() => setConnectAttempt((n) => n + 1)}
                className="pointer-events-auto mt-1 flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/25"
              >
                <RotateCw className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                <span>Retry</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Top-edge hover reveal HUD when actively controlling in Takeover mode:
            all overlaid controls fade completely out once clicked into the VM so
            they never obscure the macOS Dock or screen, and only slide/fade in
            when hovering the top edge. */}
        {isTakeover && controlling ? (
          <>
            <div
              aria-hidden
              data-pip-control=""
              className="pointer-events-auto absolute inset-x-0 top-0 z-20 h-3"
              onPointerEnter={() => setHudRevealed(true)}
            />
            <div
              data-pip-control=""
              data-hud-revealed={hudRevealed ? 'true' : 'false'}
              onPointerEnter={() => setHudRevealed(true)}
              onPointerLeave={() => setHudRevealed(false)}
              className={`absolute inset-x-0 top-0 z-30 flex justify-center p-2.5 transition-opacity duration-[var(--interaction-duration,80ms)] ${
                hudRevealed ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              <div
                role="status"
                className={`flex max-w-full items-center gap-1.5 rounded-full py-1 pl-3 pr-1.5 text-xs ${GLASS_ISLAND}`}
              >
                <span className="truncate font-medium text-white/90">{visorLabel}</span>
                <button
                  type="button"
                  aria-pressed={controlling}
                  onClick={toggleControl}
                  title="Return control (⇧Esc)"
                  className="flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/25"
                >
                  <MousePointerClick className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                  <span>Return control</span>
                </button>
                <button
                  type="button"
                  onClick={returnToPip}
                  aria-label="Minimize Cloud Mac to PiP"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-white/85 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/20 hover:text-white"
                >
                  <Minimize2 className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => { setControlling(false); setHudRevealed(false); setMode('pip'); setHidden(true) }}
                  aria-label="Hide Cloud Mac preview"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-white/85 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/20 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
                </button>
              </div>
            </div>
          </>
        ) : null}

        {/* Top-right quick controls (PiP hover or Takeover watching mode — fade away when controlling) */}
        <div
          data-pip-control=""
          aria-hidden={isTakeover && controlling}
          className={`absolute right-0 top-0 flex gap-1.5 p-2 transition-opacity duration-[var(--interaction-duration,80ms)] ${
            isTakeover && controlling
              ? 'pointer-events-none opacity-0'
              : isTakeover
                ? 'opacity-90 hover:opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
        >
          {isTakeover ? (
            <button
              type="button"
              tabIndex={controlling ? -1 : undefined}
              disabled={controlling}
              onClick={returnToPip}
              aria-label="Minimize Cloud Mac to PiP"
              className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-black/75 ${GLASS_ICON}`}
            >
              <Minimize2 className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => commitPlacement({ ...placement, width: expandedPip ? PIP_DEFAULT_WIDTH_PX : PIP_LARGE_WIDTH_PX })}
              aria-label={expandedPip ? 'Make preview smaller' : 'Make preview larger'}
              className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-black/75 ${GLASS_ICON}`}
            >
              {expandedPip
                ? <Minimize2 className="h-3 w-3" strokeWidth={2.25} aria-hidden />
                : <Maximize2 className="h-3 w-3" strokeWidth={2.25} aria-hidden />}
            </button>
          )}
          <button
            type="button"
            tabIndex={isTakeover && controlling ? -1 : undefined}
            disabled={isTakeover && controlling}
            onClick={() => { setControlling(false); setHudRevealed(false); setMode('pip'); setHidden(true) }}
            aria-label="Hide Cloud Mac preview"
            className={`flex items-center justify-center rounded-full transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-black/75 ${GLASS_ICON} ${isTakeover ? 'h-7 w-7' : 'h-6 w-6'}`}
          >
            <X className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
          </button>
        </div>

        {/* Codex-style floating bottom Visor Island (`Take over`) — fades out when controlling so it never obscures the Dock */}
        <div
          data-pip-control=""
          aria-hidden={isTakeover && controlling}
          className={`pointer-events-none absolute inset-x-0 bottom-0 flex justify-center transition-opacity duration-[var(--interaction-duration,80ms)] ${
            isTakeover ? 'p-3.5' : 'p-2'
          } ${isTakeover && controlling ? 'opacity-0' : 'opacity-100'}`}
        >
          <div
            role={isTakeover && controlling ? undefined : 'status'}
            className={`${isTakeover && controlling ? 'pointer-events-none' : 'pointer-events-auto'} flex max-w-full items-center gap-2 rounded-full ${
              isTakeover ? 'py-1.5 pl-3.5 pr-1.5 text-xs' : 'py-1 pl-3 pr-1 text-[11px]'
            } ${GLASS_ISLAND}`}
          >
            <span className="truncate font-medium text-white/90">{visorLabel}</span>
            {isTakeover ? (
              <button
                type="button"
                tabIndex={controlling ? -1 : undefined}
                disabled={controlling}
                aria-pressed={controlling}
                onClick={toggleControl}
                className="flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-950 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/90"
              >
                <MousePointerClick className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                <span>Take over</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={enterTakeover}
                className="flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-neutral-950 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/90"
              >
                <span>Take over</span>
              </button>
            )}
          </div>
        </div>

        {/* Inner corner resize grab handle in PiP mode */}
        {!isTakeover ? (
          <div
            aria-hidden
            data-pip-control=""
            data-pip-resize-handle=""
            className="absolute z-50 h-6 w-6"
            style={{
              [handleCorner.startsWith('top') ? 'top' : 'bottom']: -6,
              [handleCorner.endsWith('left') ? 'left' : 'right']: -6,
              cursor: handleCorner === 'top-left' || handleCorner === 'bottom-right' ? 'nwse-resize' : 'nesw-resize',
            }}
            onPointerDown={onResizePointerDown}
          />
        ) : null}
      </div>
    </div>
  )
}
