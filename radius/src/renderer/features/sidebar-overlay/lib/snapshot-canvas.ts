import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'

/**
 * Pure (canvas-only) helpers used by the sidebar overlay to paint a
 * dragged-tab snapshot the native overlay can show during tear-out.
 *
 * Decomposition: a single orchestrator (`buildSidebarOverlayTabSnapshotDataUrl`)
 * resolves the palette once, then delegates the actual drawing to
 * a handful of named paint primitives (`paintTabBackground`,
 * `paintTabFavicon`, `paintTabCloseIcon`, `paintTabTitle`).
 */

export type SidebarOverlaySnapshotTab = {
  active?: boolean
  faviconDataUri?: string | null
  favicons?: string[]
  leaves?: SidebarOverlaySnapshotTab[]
  title?: string
}

interface SnapshotPalette {
  activeBg: string
  inactiveBg: string
  activeText: string
  inactiveText: string
  activeFaviconBg: string
  inactiveFaviconBg: string
}

const DEFAULT_FONT = '12px system-ui'

function resolveSnapshotPalette(): SnapshotPalette {
  const frame = document.querySelector<HTMLElement>('.window-frame')
  const frameStyles = frame ? window.getComputedStyle(frame) : null
  const rootStyles = window.getComputedStyle(document.documentElement)
  const cssColor = (name: string, fallback: string) => {
    const value =
      frameStyles?.getPropertyValue(name).trim() ||
      rootStyles.getPropertyValue(name).trim()
    return value || fallback
  }
  const isDark = document.documentElement.classList.contains('dark')
  return {
    activeBg: isDark
      ? cssColor('--theme-surface-panel', 'rgba(60, 60, 65, 0.95)')
      : '#ffffff',
    inactiveBg: cssColor('--window-c-tab-hover-bg', 'rgba(255, 255, 255, 0.5)'),
    activeText: cssColor('--window-c-tab-active-text', '#000000'),
    inactiveText: cssColor('--window-c-tab-inactive-text', '#000000'),
    activeFaviconBg: cssColor('--window-c-tab-active-favicon-bg', 'rgba(0, 0, 0, 0.08)'),
    inactiveFaviconBg: cssColor('--window-c-tab-favicon-bg', 'rgba(0, 0, 0, 0.06)'),
  }
}

function loadImageForSnapshot(src: string, signal?: AbortSignal): Promise<HTMLImageElement | null> {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve) => {
    const image = new Image()
    let settled = false
    const cleanup = () => {
      if (settled) return
      settled = true
      image.onload = null
      image.onerror = null
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      cleanup()
      // Drop the in-flight load so the browser can release the slot.
      image.src = ''
      resolve(null)
    }
    image.onload = () => {
      cleanup()
      resolve(image)
    }
    image.onerror = () => {
      cleanup()
      resolve(null)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    image.src = src
  })
}

function paintTabBackground(
  ctx: CanvasRenderingContext2D,
  palette: SnapshotPalette,
  active: boolean,
  width: number,
  height: number,
): void {
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = active ? palette.activeBg : palette.inactiveBg
  ctx.beginPath()
  ctx.roundRect(0, 0, width, height, 8)
  ctx.fill()
}

function paintTabCloseIcon(
  ctx: CanvasRenderingContext2D,
  palette: SnapshotPalette,
  active: boolean,
  centerX: number,
  centerY: number,
): void {
  ctx.save()
  ctx.strokeStyle = active ? palette.activeText : palette.inactiveText
  ctx.globalAlpha = 0.7
  ctx.lineWidth = 1.5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(centerX - 3, centerY - 3)
  ctx.lineTo(centerX + 3, centerY + 3)
  ctx.moveTo(centerX + 3, centerY - 3)
  ctx.lineTo(centerX - 3, centerY + 3)
  ctx.stroke()
  ctx.restore()
}

async function paintTabFavicon(
  ctx: CanvasRenderingContext2D,
  palette: SnapshotPalette,
  snapshotTab: SidebarOverlaySnapshotTab,
  x: number,
  y: number,
  tileRadius: number,
  signal?: AbortSignal,
): Promise<void> {
  const favicon = snapshotTab.favicons?.[0]
  const faviconDataUri =
    snapshotTab.faviconDataUri ??
    getCachedFaviconDataUri(favicon) ??
    await ensureFaviconDataUri(favicon)
  if (signal?.aborted) return
  const image = faviconDataUri ? await loadImageForSnapshot(faviconDataUri, signal) : null
  if (image) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(x + 1, y + 1, 16, 16, 3)
    ctx.clip()
    ctx.drawImage(image, x + 1, y + 1, 16, 16)
    ctx.restore()
    return
  }

  ctx.fillStyle = snapshotTab.active ? palette.activeFaviconBg : palette.inactiveFaviconBg
  ctx.beginPath()
  ctx.roundRect(x, y, 18, 18, tileRadius)
  ctx.fill()
  ctx.fillStyle = 'rgba(0,0,0,0.28)'
  ctx.beginPath()
  ctx.arc(x + 9, y + 9, 6, 0, Math.PI * 2)
  ctx.fill()
}

function paintTabTitle(
  ctx: CanvasRenderingContext2D,
  palette: SnapshotPalette,
  active: boolean,
  title: string,
  x: number,
  y: number,
  maxWidth: number,
): void {
  ctx.fillStyle = active ? palette.activeText : palette.inactiveText
  ctx.font = DEFAULT_FONT
  ctx.textBaseline = 'middle'
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, 0, Math.max(1, maxWidth), ctx.canvas.height)
  ctx.clip()
  ctx.fillText(title, x, y)
  ctx.restore()
}

export async function buildSidebarOverlayTabSnapshotDataUrl(
  tab: SidebarOverlaySnapshotTab | undefined,
  rect: { width: number; height: number },
  options?: { signal?: AbortSignal },
): Promise<string | undefined> {
  if (!tab) return undefined
  const signal = options?.signal
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined

  const palette = resolveSnapshotPalette()
  const active = Boolean(tab.active)
  paintTabBackground(ctx, palette, active, width, height)

  const leaves = tab.leaves?.filter(Boolean) ?? []
  if (leaves.length > 1) {
    const gap = 2
    const groupX = 8
    const groupWidth = Math.max(1, width - groupX * 2)
    const segmentWidth = (groupWidth - gap * (leaves.length - 1)) / leaves.length
    const iconY = Math.max(0, Math.round((height - 18) / 2))

    for (let index = 0; index < leaves.length; index++) {
      if (signal?.aborted) return undefined
      const leaf = leaves[index]
      const segmentX = groupX + index * (segmentWidth + gap)
      const contentInsetLeft = index === 0 ? 0 : 4
      await paintTabFavicon(ctx, palette, leaf, segmentX + contentInsetLeft, iconY, 3, signal)

      const titleX = segmentX + contentInsetLeft + 18 + 4
      const closeCenterX = segmentX + segmentWidth - 11
      const titleMaxWidth = closeCenterX - titleX - 8
      paintTabTitle(ctx, palette, active, leaf.title || 'New Tab', titleX, height / 2, titleMaxWidth)
      paintTabCloseIcon(ctx, palette, active, closeCenterX, height / 2)
    }

    if (signal?.aborted) return undefined
    try {
      return canvas.toDataURL('image/png')
    } catch {
      return undefined
    }
  }

  const iconY = Math.max(0, Math.round((height - 18) / 2))
  await paintTabFavicon(ctx, palette, tab, 8, iconY, 4, signal)
  if (signal?.aborted) return undefined
  paintTabTitle(ctx, palette, active, tab.title || 'New Tab', 34, height / 2, width - 34 - 8)
  try {
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}
