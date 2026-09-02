import * as React from 'react'
import { mermaid, type MermaidConfig } from '@streamdown/mermaid'
import { Download, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useIsCodeFenceIncomplete } from 'streamdown'

import { CodeBlock } from './CodeBlock'
import {
  MARKDOWN_BLOCK_FRAME_CLASS,
  MarkdownBlockActionButton,
  MarkdownBlockCopyButton,
} from './MarkdownBlockChrome'

const MIN_ZOOM = 0.5
const MAX_ZOOM = 3
const ZOOM_STEP = 0.1
const MERMAID_MIN_STAGE_HEIGHT_REM = 6.25
const MERMAID_MAX_SOURCE_HEIGHT_REM = 18
const MERMAID_SOURCE_LINE_HEIGHT_REM = 1.125

const LIGHT_THEME: MermaidConfig['themeVariables'] = {
  background: '#f5f5f5',
  primaryColor: '#e5e5e5',
  primaryTextColor: '#171717',
  primaryBorderColor: '#a3a3a3',
  secondaryColor: '#fafafa',
  secondaryTextColor: '#171717',
  secondaryBorderColor: '#d4d4d4',
  tertiaryColor: '#ffffff',
  tertiaryTextColor: '#171717',
  tertiaryBorderColor: '#d4d4d4',
  lineColor: '#737373',
  textColor: '#171717',
  edgeLabelBackground: '#f5f5f5',
  mainBkg: '#e5e5e5',
  nodeBorder: '#a3a3a3',
  clusterBkg: '#fafafa',
  clusterBorder: '#d4d4d4',
}

const DARK_THEME: MermaidConfig['themeVariables'] = {
  background: '#262626',
  primaryColor: '#404040',
  primaryTextColor: '#f5f5f5',
  primaryBorderColor: '#737373',
  secondaryColor: '#262626',
  secondaryTextColor: '#f5f5f5',
  secondaryBorderColor: '#525252',
  tertiaryColor: '#171717',
  tertiaryTextColor: '#f5f5f5',
  tertiaryBorderColor: '#525252',
  lineColor: '#a3a3a3',
  textColor: '#f5f5f5',
  edgeLabelBackground: '#262626',
  mainBkg: '#404040',
  nodeBorder: '#737373',
  clusterBkg: '#262626',
  clusterBorder: '#525252',
}

function useIsDarkMode() {
  const [isDarkMode, setIsDarkMode] = React.useState(() => {
    if (typeof document === 'undefined') return false
    return document.documentElement.classList.contains('dark')
  })

  React.useEffect(() => {
    const root = document.documentElement
    const update = () => setIsDarkMode(root.classList.contains('dark'))
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [])

  return isDarkMode
}

interface DiagramPosition {
  x: number
  y: number
}

interface DiagramView {
  position: DiagramPosition
  zoom: number
}

function clampZoom(zoom: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(3))))
}

function diagramTransform(position: DiagramPosition, transientZoom = 1) {
  return `translate3d(${position.x}px, ${position.y}px, 0) scale(${transientZoom})`
}

function mermaidNaturalWidth(svg: string) {
  const viewBox = svg.match(/\bviewBox=["']\s*[-+\d.e]+[ ,]+[-+\d.e]+[ ,]+([-+\d.e]+)[ ,]+[-+\d.e]+\s*["']/i)
  const width = Number(viewBox?.[1])
  return Number.isFinite(width) && width > 0 ? width : null
}

function diagramPercentage(zoom: number) {
  return `${Number((zoom * 100).toFixed(3))}%`
}

function diagramWidth(zoom: number, naturalWidth: number | null) {
  if (naturalWidth === null) return diagramPercentage(zoom)
  return `${Number((naturalWidth * zoom).toFixed(3))}px`
}

function mermaidStageHeight(code: string) {
  const lineCount = Math.max(1, code.split('\n').length)
  const height = Math.min(
    MERMAID_MAX_SOURCE_HEIGHT_REM,
    Math.max(MERMAID_MIN_STAGE_HEIGHT_REM, lineCount * MERMAID_SOURCE_LINE_HEIGHT_REM),
  )
  return `${Number(height.toFixed(3))}rem`
}

function downloadMermaidSvg(svg: string) {
  const normalizedSvg = svg.includes('xmlns=')
    ? svg
    : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
  const blob = new Blob([normalizedSvg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'mermaid-diagram.svg'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function MermaidZoomControls({
  canReset,
  onReset,
  onZoomIn,
  onZoomOut,
  svg,
  zoom,
}: {
  canReset: boolean
  onReset: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  svg: string
  zoom: number
}) {
  const iconClassName = 'size-3.5'
  const hasDiagram = Boolean(svg)

  return (
    <div
      className="chat-mermaid-controls-surface pointer-events-none absolute left-2 top-2 z-10 flex flex-col gap-0.5 p-0.5 opacity-0 shadow-sm transition-opacity group-hover/markdown-block:pointer-events-auto group-hover/markdown-block:opacity-100 group-focus-within/markdown-block:pointer-events-auto group-focus-within/markdown-block:opacity-100"
      data-chat-mermaid-zoom-actions=""
    >
      <MarkdownBlockActionButton
        ariaLabel="Zoom in"
        disabled={!hasDiagram || zoom >= MAX_ZOOM}
        onClick={(event) => {
          event.stopPropagation()
          onZoomIn()
        }}
        showOnBlockHover={false}
      >
        <ZoomIn className={iconClassName} strokeWidth={1.8} />
      </MarkdownBlockActionButton>
      <MarkdownBlockActionButton
        ariaLabel="Zoom out"
        disabled={!hasDiagram || zoom <= MIN_ZOOM}
        onClick={(event) => {
          event.stopPropagation()
          onZoomOut()
        }}
        showOnBlockHover={false}
      >
        <ZoomOut className={iconClassName} strokeWidth={1.8} />
      </MarkdownBlockActionButton>
      <MarkdownBlockActionButton
        ariaLabel="Reset diagram view"
        disabled={!hasDiagram || !canReset}
        onClick={(event) => {
          event.stopPropagation()
          onReset()
        }}
        showOnBlockHover={false}
      >
        <RotateCcw className={iconClassName} strokeWidth={1.8} />
      </MarkdownBlockActionButton>
    </div>
  )
}

function MermaidHeaderActions({
  code,
  fullscreen,
  onDownload,
  onFullscreen,
  svg,
}: {
  code: string
  fullscreen: boolean
  onDownload: () => void
  onFullscreen: () => void
  svg: string
}) {
  const iconClassName = 'size-3.5'
  const hasDiagram = Boolean(svg)

  return (
    <div
      className="pointer-events-none flex flex-row items-center gap-0.5 opacity-0 transition-opacity group-hover/markdown-block:pointer-events-auto group-hover/markdown-block:opacity-100 group-focus-within/markdown-block:pointer-events-auto group-focus-within/markdown-block:opacity-100"
      data-chat-mermaid-file-actions=""
    >
      <MarkdownBlockCopyButton text={code} showOnBlockHover={false} />
      <MarkdownBlockActionButton
        ariaLabel="Download diagram"
        disabled={!hasDiagram}
        onClick={(event) => {
          event.stopPropagation()
          onDownload()
        }}
        showOnBlockHover={false}
      >
        <Download className={iconClassName} strokeWidth={1.8} />
      </MarkdownBlockActionButton>
      <MarkdownBlockActionButton
        ariaLabel={fullscreen ? 'Exit fullscreen' : 'View fullscreen'}
        disabled={!hasDiagram}
        onClick={(event) => {
          event.stopPropagation()
          onFullscreen()
        }}
        showOnBlockHover={false}
      >
        {fullscreen
          ? <Minimize2 className={iconClassName} strokeWidth={1.8} />
          : <Maximize2 className={iconClassName} strokeWidth={1.8} />}
      </MarkdownBlockActionButton>
    </div>
  )
}

function MermaidCanvas({
  controls,
  fullscreen = false,
  minimumHeight,
  onViewChange,
  position,
  svg,
  zoom,
}: {
  controls: React.ReactNode
  fullscreen?: boolean
  minimumHeight: string
  onViewChange: (view: DiagramView) => void
  position: DiagramPosition
  svg: string
  zoom: number
}) {
  const [dragging, setDragging] = React.useState(false)
  const naturalWidth = React.useMemo(() => mermaidNaturalWidth(svg), [svg])
  const draggingRef = React.useRef(false)
  const dragOriginRef = React.useRef<DiagramPosition | null>(null)
  const positionOriginRef = React.useRef<DiagramPosition | null>(null)
  const pendingPositionRef = React.useRef<DiagramPosition | null>(null)
  const canvasRef = React.useRef<HTMLDivElement>(null)
  const transformRef = React.useRef<HTMLDivElement>(null)
  const livePositionRef = React.useRef(position)
  const liveZoomRef = React.useRef(zoom)
  const layoutZoomRef = React.useRef(zoom)
  const animationFrameRef = React.useRef<number | null>(null)
  const pinchCommitTimeoutRef = React.useRef<number | null>(null)

  const applyLiveTransform = React.useCallback(() => {
    animationFrameRef.current = null
    if (!transformRef.current) return
    const transientZoom = liveZoomRef.current / layoutZoomRef.current
    transformRef.current.style.transform = diagramTransform(livePositionRef.current, transientZoom)
  }, [])

  const scheduleLiveTransform = React.useCallback(() => {
    if (animationFrameRef.current !== null) return
    animationFrameRef.current = window.requestAnimationFrame(applyLiveTransform)
  }, [applyLiveTransform])

  const commitLiveView = React.useCallback(() => {
    if (animationFrameRef.current !== null) {
      window.cancelAnimationFrame(animationFrameRef.current)
      applyLiveTransform()
    }
    onViewChange({
      position: livePositionRef.current,
      zoom: liveZoomRef.current,
    })
  }, [applyLiveTransform, onViewChange])

  React.useLayoutEffect(() => {
    if (pinchCommitTimeoutRef.current !== null) {
      window.clearTimeout(pinchCommitTimeoutRef.current)
      pinchCommitTimeoutRef.current = null
    }
    livePositionRef.current = position
    liveZoomRef.current = zoom
    layoutZoomRef.current = zoom
    if (transformRef.current) {
      transformRef.current.style.willChange = draggingRef.current ? 'transform' : 'auto'
    }
    applyLiveTransform()
  }, [applyLiveTransform, position, zoom])

  React.useEffect(() => () => {
    if (animationFrameRef.current !== null) {
      window.cancelAnimationFrame(animationFrameRef.current)
    }
    if (pinchCommitTimeoutRef.current !== null) {
      window.clearTimeout(pinchCommitTimeoutRef.current)
    }
  }, [])

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()

      const currentZoom = liveZoomRef.current
      const nextZoom = clampZoom(currentZoom * Math.exp(-event.deltaY * 0.01))
      if (nextZoom === currentZoom) return
      if (transformRef.current) transformRef.current.style.willChange = 'transform'

      const bounds = canvas.getBoundingClientRect()
      const pointer = {
        x: event.clientX - bounds.left - bounds.width / 2,
        y: event.clientY - bounds.top - bounds.height / 2,
      }
      const currentPosition = livePositionRef.current
      const zoomRatio = nextZoom / currentZoom
      livePositionRef.current = {
        x: pointer.x - (pointer.x - currentPosition.x) * zoomRatio,
        y: pointer.y - (pointer.y - currentPosition.y) * zoomRatio,
      }
      liveZoomRef.current = nextZoom
      scheduleLiveTransform()

      if (pinchCommitTimeoutRef.current !== null) {
        window.clearTimeout(pinchCommitTimeoutRef.current)
      }
      pinchCommitTimeoutRef.current = window.setTimeout(() => {
        pinchCommitTimeoutRef.current = null
        commitLiveView()
      }, 120)
    }

    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [commitLiveView, scheduleLiveTransform])

  const finishDragging = React.useCallback((pointerId?: number) => {
    const nextPosition = pendingPositionRef.current
    const transform = transformRef.current

    if (nextPosition) {
      livePositionRef.current = nextPosition
      commitLiveView()
    }
    if (pointerId !== undefined && transform?.hasPointerCapture(pointerId)) {
      transform.releasePointerCapture(pointerId)
    }

    draggingRef.current = false
    setDragging(false)
    dragOriginRef.current = null
    positionOriginRef.current = null
    pendingPositionRef.current = null
  }, [commitLiveView])

  return (
    <div
      className={`chat-mermaid-diagram relative flex w-full select-none items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-950 ${fullscreen ? 'min-h-0 flex-1' : 'min-h-25 py-3'}`}
      data-chat-mermaid-canvas=""
      ref={canvasRef}
      style={fullscreen ? undefined : { minHeight: minimumHeight }}
    >
      {controls}
      <div
        className="flex w-full items-center justify-center"
        data-chat-mermaid-transform=""
        onPointerDown={(event) => {
          if (event.button !== 0 || event.isPrimary === false) return
          event.preventDefault()
          if (pinchCommitTimeoutRef.current !== null) {
            window.clearTimeout(pinchCommitTimeoutRef.current)
            pinchCommitTimeoutRef.current = null
          }
          draggingRef.current = true
          event.currentTarget.style.willChange = 'transform'
          setDragging(true)
          dragOriginRef.current = { x: event.clientX, y: event.clientY }
          positionOriginRef.current = livePositionRef.current
          pendingPositionRef.current = livePositionRef.current
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current || !dragOriginRef.current || !positionOriginRef.current) return
          const nextPosition = {
            x: positionOriginRef.current.x + event.clientX - dragOriginRef.current.x,
            y: positionOriginRef.current.y + event.clientY - dragOriginRef.current.y,
          }
          pendingPositionRef.current = nextPosition
          livePositionRef.current = nextPosition
          scheduleLiveTransform()
        }}
        onPointerUp={(event) => {
          finishDragging(event.pointerId)
        }}
        onPointerCancel={() => {
          finishDragging()
        }}
        onDragStart={(event) => event.preventDefault()}
        ref={transformRef}
        role="application"
        style={{
          cursor: dragging ? 'grabbing' : 'grab',
          touchAction: 'none',
          transform: diagramTransform(position),
          transformOrigin: 'center center',
          willChange: dragging ? 'transform' : 'auto',
        }}
      >
        <div
          className="flex shrink-0 items-center justify-center"
          data-chat-mermaid-vector=""
          style={{
            maxWidth: diagramPercentage(zoom),
            width: diagramWidth(zoom, naturalWidth),
          }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>
  )
}

function MermaidFrame({ actions, children }: { actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={MARKDOWN_BLOCK_FRAME_CLASS} data-chat-mermaid-block="">
      <div className="mb-3 flex items-center justify-between gap-2 text-sm leading-5">
        <span>mermaid</span>
        {actions}
      </div>
      {children}
    </div>
  )
}

export function MermaidBlock({ code }: { code: string }) {
  const isCodeFenceIncomplete = useIsCodeFenceIncomplete()
  const isDarkMode = useIsDarkMode()
  const reactId = React.useId()
  const [svg, setSvg] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [zoom, setZoom] = React.useState(1)
  const [position, setPosition] = React.useState<DiagramPosition>({ x: 0, y: 0 })
  const stageHeight = React.useMemo(() => mermaidStageHeight(code), [code])

  const resetView = React.useCallback(() => {
    setZoom(1)
    setPosition({ x: 0, y: 0 })
  }, [])

  const updateView = React.useCallback((view: DiagramView) => {
    setPosition(view.position)
    setZoom(view.zoom)
  }, [])

  React.useEffect(() => {
    if (!fullscreen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fullscreen])

  React.useEffect(() => {
    if (isCodeFenceIncomplete) return

    let cancelled = false
    setSvg('')
    setError(null)
    resetView()

    const config: MermaidConfig = {
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      themeVariables: isDarkMode ? DARK_THEME : LIGHT_THEME,
    }
    const id = `radius-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`

    void mermaid.getMermaid(config).render(id, code).then(({ svg: renderedSvg }) => {
      if (!cancelled) setSvg(renderedSvg)
    }).catch((reason: unknown) => {
      if (cancelled) return
      setError(reason instanceof Error ? reason.message : 'Unable to render Mermaid diagram.')
    })

    return () => {
      cancelled = true
    }
  }, [code, isCodeFenceIncomplete, isDarkMode, reactId, resetView])

  const zoomControls = (
    <MermaidZoomControls
      canReset={zoom !== 1 || position.x !== 0 || position.y !== 0}
      onReset={resetView}
      onZoomIn={() => setZoom((current) => Math.min(MAX_ZOOM, Number((current + ZOOM_STEP).toFixed(1))))}
      onZoomOut={() => setZoom((current) => Math.max(MIN_ZOOM, Number((current - ZOOM_STEP).toFixed(1))))}
      svg={svg}
      zoom={zoom}
    />
  )
  const headerActions = (
    <MermaidHeaderActions
      code={code}
      fullscreen={fullscreen}
      onDownload={() => downloadMermaidSvg(svg)}
      onFullscreen={() => setFullscreen((current) => !current)}
      svg={svg}
    />
  )

  // Rendering a partially streamed diagram on every token is expensive and
  // produces noisy parser failures. Preserve the source until the outer fence
  // closes, then render the completed diagram inside Radius block chrome.
  if (isCodeFenceIncomplete) {
    return (
      <MermaidFrame actions={<MarkdownBlockCopyButton text={code} />}>
        <CodeBlock
          code={code}
          language="mermaid"
          className="min-w-max"
          containerClassName="m-0 overflow-x-auto"
          customStyle={{
            borderRadius: 0,
            height: stageHeight,
            margin: 0,
            maxHeight: `${MERMAID_MAX_SOURCE_HEIGHT_REM}rem`,
            overflowY: 'auto',
            padding: 0,
            background: 'transparent',
          }}
        />
      </MermaidFrame>
    )
  }

  return (
    <MermaidFrame actions={headerActions}>
      {error ? (
        <div className="space-y-2" role="alert">
          <p className="text-xs text-red-600 dark:text-red-400">Mermaid could not render this diagram.</p>
          <CodeBlock
            code={code}
            language="mermaid"
            className="min-w-max"
            containerClassName="m-0 overflow-x-auto"
            customStyle={{
              borderRadius: 0,
              margin: 0,
              padding: 0,
              background: 'transparent',
            }}
          />
        </div>
      ) : svg && !fullscreen ? (
        <MermaidCanvas
          controls={zoomControls}
          minimumHeight={stageHeight}
          onViewChange={updateView}
          position={position}
          svg={svg}
          zoom={zoom}
        />
      ) : (
        <div
          className="flex min-h-25 items-center justify-center text-xs text-neutral-500 dark:text-neutral-400"
          data-chat-mermaid-loading=""
          style={{ height: stageHeight }}
        >
          {fullscreen ? 'Diagram open in fullscreen' : 'Rendering diagram…'}
        </div>
      )}
      {fullscreen && typeof document !== 'undefined'
        ? createPortal(
          <div
            className="group/markdown-block fixed inset-0 z-[100] flex flex-col bg-white p-4 text-neutral-600 dark:bg-neutral-950 dark:text-neutral-300"
            data-chat-mermaid-fullscreen=""
          >
            <div className="mb-3 flex items-center justify-between gap-2 text-sm leading-5">
              <span>mermaid</span>
              {headerActions}
            </div>
            <MermaidCanvas
              controls={zoomControls}
              fullscreen
              minimumHeight={stageHeight}
              onViewChange={updateView}
              position={position}
              svg={svg}
              zoom={zoom}
            />
          </div>,
          document.body,
        )
        : null}
    </MermaidFrame>
  )
}
