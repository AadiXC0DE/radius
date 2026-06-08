import * as React from 'react'
import { createPortal } from 'react-dom'

type TooltipPlacement = 'top' | 'bottom' | 'auto'

type TooltipProps = {
  title: string
  titleIcon?: React.ReactNode
  titleSuffix?: React.ReactNode
  description?: string
  descriptionShimmer?: boolean
  shortcut?: string
  shortcutDescription?: string
  open?: boolean
  children: React.ReactNode
  placement?: TooltipPlacement
  fullWidth?: boolean
  align?: 'start' | 'center'
}

type NativeTooltipPlacement = 'below' | 'above'

type NativeTooltipApi = {
  show: (request: {
    promptId: string
    anchorRect: { x: number; y: number; width: number; height: number }
    title: string
    shortcut?: string | null
    placement?: NativeTooltipPlacement
    delayMs?: number
  }) => Promise<boolean>
  hide: (request: { promptId: string }) => Promise<boolean>
}

let openTooltipsCount = 0
let lastTooltipCloseAt = 0

const RECENT_CLOSE_MS = 300
const HOVER_OPEN_DELAY_MS = 500
const POSITION_OFFSET = 8

function isCommandKey(part: string) {
  const lower = part.toLowerCase()
  return part === '⌘' || part === '⇧' || lower === 'cmd' || lower === 'command' || lower === 'shift'
}

function getNativeTooltipApi(): NativeTooltipApi | null {
  if (typeof window === 'undefined') return null
  const browserShell = (window as unknown as { browserShell?: { tooltip?: NativeTooltipApi } }).browserShell
  const api = browserShell?.tooltip
  return api && typeof api.show === 'function' && typeof api.hide === 'function' ? api : null
}

function toNativePlacement(placement: TooltipPlacement): NativeTooltipPlacement | undefined {
  if (placement === 'top') return 'above'
  if (placement === 'bottom') return 'below'
  return undefined
}

export function Tooltip({
  title,
  titleIcon,
  titleSuffix,
  description,
  descriptionShimmer,
  shortcut,
  shortcutDescription,
  open: controlledOpen,
  children,
  fullWidth,
  placement = 'auto',
  align = 'start',
}: TooltipProps) {
  const [internalOpen, setInternalOpen] = React.useState(false)
  const canUseNativeTooltip = !titleIcon && !titleSuffix && !description && !shortcutDescription && controlledOpen === undefined
  const useNativeTooltip = canUseNativeTooltip && Boolean(getNativeTooltipApi())
  const nativePromptId = React.useId()
  const open = useNativeTooltip ? false : controlledOpen ?? internalOpen
  const triggerRef = React.useRef<HTMLDivElement | null>(null)
  const tooltipRef = React.useRef<HTMLDivElement | null>(null)
  const [coords, setCoords] = React.useState<{ top: number; left: number } | null>(null)
  const [resolvedPlacement, setResolvedPlacement] = React.useState<'top' | 'bottom'>('bottom')
  const delayRef = React.useRef<number | null>(null)
  const wasOpenRef = React.useRef(false)
  const nativeHoveringRef = React.useRef(false)

  const sendNativeShow = React.useCallback(() => {
    if (!useNativeTooltip) return
    const api = getNativeTooltipApi()
    const trigger = triggerRef.current
    if (!api || !trigger) return

    const rect = trigger.getBoundingClientRect()
    void api
      .show({
        promptId: `ui-tooltip:${nativePromptId}`,
        anchorRect: {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
        title,
        shortcut: shortcut ?? null,
        placement: toNativePlacement(placement),
      })
      .catch(() => {})
  }, [nativePromptId, placement, shortcut, title, useNativeTooltip])

  const sendNativeHide = React.useCallback(() => {
    const api = getNativeTooltipApi()
    if (!api) return
    void api.hide({ promptId: `ui-tooltip:${nativePromptId}` }).catch(() => {})
  }, [nativePromptId])

  React.useLayoutEffect(() => {
    if (!open) return

    let frameId: number | null = null

    function updatePosition() {
      if (!triggerRef.current) return
      const triggerRect = triggerRef.current.getBoundingClientRect()
      const tooltipEl = tooltipRef.current
      const tooltipHeight = tooltipEl?.offsetHeight ?? 0
      const tooltipWidth = tooltipEl?.offsetWidth ?? 0

      let nextPlacement: 'top' | 'bottom'
      if (placement === 'top' || placement === 'bottom') {
        nextPlacement = placement
      } else {
        const spaceBelow = window.innerHeight - triggerRect.bottom
        const spaceAbove = triggerRect.top
        const requiredSpace = tooltipHeight ? tooltipHeight + POSITION_OFFSET * 2 : 0
        nextPlacement = spaceBelow < requiredSpace && spaceAbove > spaceBelow ? 'top' : 'bottom'
      }

      let top =
        nextPlacement === 'top'
          ? triggerRect.top - (tooltipHeight || 0) - POSITION_OFFSET
          : triggerRect.bottom + POSITION_OFFSET

      if (nextPlacement === 'top' && tooltipHeight) {
        top = Math.max(POSITION_OFFSET, top)
      }
      if (nextPlacement === 'bottom' && tooltipHeight) {
        const overflow = top + tooltipHeight + POSITION_OFFSET - window.innerHeight
        if (overflow > 0) top = Math.max(POSITION_OFFSET, top - overflow)
      }

      let left =
        align === 'center' && tooltipWidth
          ? triggerRect.left + triggerRect.width / 2 - tooltipWidth / 2
          : triggerRect.left

      if (tooltipWidth) {
        const overflowRight = left + tooltipWidth + POSITION_OFFSET - window.innerWidth
        if (overflowRight > 0) left = Math.max(POSITION_OFFSET, left - overflowRight)
        left = Math.max(POSITION_OFFSET, left)
      }

      setResolvedPlacement(nextPlacement)
      setCoords({ top, left })
    }

    updatePosition()
    frameId = window.requestAnimationFrame(updatePosition)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)

    return () => {
      if (frameId) window.cancelAnimationFrame(frameId)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, placement, align, title, description, shortcut, shortcutDescription])

  function beginOpenDelay() {
    if (useNativeTooltip) {
      nativeHoveringRef.current = true
      sendNativeShow()
      return
    }
    if (controlledOpen !== undefined) return
    if (delayRef.current) window.clearTimeout(delayRef.current)
    if (openTooltipsCount > 0 || Date.now() - lastTooltipCloseAt < RECENT_CLOSE_MS) {
      setInternalOpen(true)
      return
    }
    delayRef.current = window.setTimeout(() => setInternalOpen(true), HOVER_OPEN_DELAY_MS)
  }

  function cancelOpenDelayAndClose() {
    if (useNativeTooltip) {
      nativeHoveringRef.current = false
      sendNativeHide()
      return
    }
    if (controlledOpen !== undefined) return
    if (delayRef.current) window.clearTimeout(delayRef.current)
    delayRef.current = null
    setInternalOpen(false)
  }

  React.useEffect(() => () => {
    if (delayRef.current) window.clearTimeout(delayRef.current)
  }, [])

  React.useEffect(() => {
    if (!useNativeTooltip || !nativeHoveringRef.current) return
    sendNativeShow()
  }, [sendNativeShow, useNativeTooltip])

  React.useEffect(() => {
    return () => {
      sendNativeHide()
    }
  }, [sendNativeHide])

  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      openTooltipsCount += 1
      wasOpenRef.current = true
    } else if (!open && wasOpenRef.current) {
      openTooltipsCount = Math.max(0, openTooltipsCount - 1)
      wasOpenRef.current = false
      lastTooltipCloseAt = Date.now()
    }
    return () => {
      if (wasOpenRef.current) {
        openTooltipsCount = Math.max(0, openTooltipsCount - 1)
        wasOpenRef.current = false
        lastTooltipCloseAt = Date.now()
      }
    }
  }, [open])

  return (
    <div
      onMouseEnter={beginOpenDelay}
      onMouseLeave={cancelOpenDelayAndClose}
      onFocus={beginOpenDelay}
      onBlur={cancelOpenDelayAndClose}
      onPointerDown={cancelOpenDelayAndClose}
      style={fullWidth ? { display: 'block', width: '100%' } : undefined}
    >
      <div ref={triggerRef} className={fullWidth ? undefined : 'inline-flex'} style={fullWidth ? { display: 'block', width: '100%' } : undefined}>
        {children}
      </div>
      {open && coords && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={tooltipRef}
              role="tooltip"
              data-placement={resolvedPlacement}
              className="pointer-events-none fixed z-[9999] w-max max-w-[280px] rounded-xl border border-black/10 bg-[#1a1a1a] px-3 py-2 text-left shadow-[0_10px_30px_rgba(0,0,0,0.18)] dark:border-white/10 dark:bg-[#fafafa] dark:text-[#1a1a1a]"
              style={{ top: coords.top, left: coords.left }}
            >
              <div className={shortcutDescription ? 'flex flex-col items-center gap-1' : 'flex items-start justify-between gap-3'}>
                <span className="min-w-0 text-xs font-semibold text-[#fafafa] dark:text-[#1a1a1a]">
                  {titleIcon || titleSuffix ? (
                    <span className="inline-flex items-center gap-1.5">
                      {titleIcon}
                      <span>{title}{titleSuffix}</span>
                    </span>
                  ) : (
                    title
                  )}
                </span>
                {shortcut && shortcutDescription ? (
                  <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] leading-none text-white/75 dark:text-black/70">
                    <kbd className="inline-flex min-w-[20px] items-center justify-center rounded-md border border-white/12 bg-white/6 px-1.5 py-1 text-[10px] font-semibold leading-none text-white/85 dark:border-black/10 dark:bg-black/4 dark:text-black/80">
                      {shortcut}
                    </kbd>
                    <span>{shortcutDescription}</span>
                  </span>
                ) : shortcut ? (
                  <span className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap">
                    {shortcut
                      .split(/\s*\+\s*|\s+/)
                      .filter(Boolean)
                      .map((part, index) => (
                        <kbd
                          key={`${part}-${index}`}
                          className={`inline-flex min-w-[20px] items-center justify-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                            isCommandKey(part)
                              ? 'border-white/20 bg-white/12 text-white dark:border-black/15 dark:bg-black/6 dark:text-black'
                              : 'border-white/12 bg-white/6 text-white/80 dark:border-black/10 dark:bg-black/4 dark:text-black/80'
                          }`}
                        >
                          {part}
                        </kbd>
                      ))}
                  </span>
                ) : null}
              </div>
              {description ? (
                <div
                  className={`mt-1 text-[11px] leading-relaxed text-white/75 dark:text-black/70 ${
                    descriptionShimmer ? 'shimmer-text' : ''
                  }`}
                >
                  {description}
                </div>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
