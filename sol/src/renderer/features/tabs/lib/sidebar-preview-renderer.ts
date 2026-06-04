import { ensureFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import { getBrowserTabChromeTitle } from './browser-tab-title'
import type { BrowserTabDisplayTitleSource } from './browser-tab-display-metadata'
import type { SidebarTabPreviewShape } from './sidebar-drag-model'
import { SIDEBAR_LAYOUT_METRICS } from './sidebar-layout-model'
import { isTabSlotEntryActive, isTabSlotLeafActive } from './tab-slot-active-state'
import type { TabGroup } from '../groups/tab-groups'
import type { TabSlotView } from './tab-slots'

type SidebarPreviewTab = {
  active: boolean
  canGoBack: boolean
  canGoForward: boolean
  devToolsOpened: boolean
  displayTitle?: string | null
  displayTitleSource?: BrowserTabDisplayTitleSource | null
  favicons: string[]
  loadProgress: number
  loading: boolean
  tabId: number
  title: string
  url: string
  webContentsId: number
}

type SidebarTabPreviewEntry = {
  kind: 'single' | 'split'
  tab: SidebarPreviewTab
  leaves: TabSlotView['leaves']
}

const SIDEBAR_TAB_GEOMETRY = SIDEBAR_LAYOUT_METRICS

function readCssVariable(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

async function loadPreviewFavicon(faviconSrc: string, size: number): Promise<HTMLImageElement | null> {
  if (!faviconSrc) return null
  try {
    const faviconDataUri = await ensureFaviconDataUri(faviconSrc)
    const drawableFaviconSrc = faviconDataUri || (faviconSrc.startsWith('data:') ? faviconSrc : '')
    if (!drawableFaviconSrc) {
      throw new Error('favicon data uri unavailable')
    }
    const favicon = new Image()
    favicon.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      favicon.onload = () => resolve()
      favicon.onerror = () => reject(new Error('favicon decode failed'))
      favicon.src = drawableFaviconSrc
    })
    const testCanvas = document.createElement('canvas')
    testCanvas.width = size
    testCanvas.height = size
    const testContext = testCanvas.getContext('2d')
    testContext?.drawImage(favicon, 0, 0, size, size)
    testCanvas.toDataURL('image/png')
    return favicon
  } catch {
    return null
  }
}

function ellipsizeCanvasText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  if (context.measureText(text).width <= maxWidth) return text
  const ellipsis = '...'
  if (context.measureText(ellipsis).width > maxWidth) return ''

  let low = 0
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (context.measureText(`${text.slice(0, mid)}${ellipsis}`).width <= maxWidth) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return `${text.slice(0, low)}${ellipsis}`
}

function drawPreviewText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
) {
  const clippedText = ellipsizeCanvasText(context, text, maxWidth)
  if (!clippedText) return
  context.fillText(clippedText, x, y)
}

function drawPreviewCloseGlyph(context: CanvasRenderingContext2D, x: number, y: number, color: string) {
  const iconSize = 14
  const iconInset = (SIDEBAR_TAB_GEOMETRY.closeSize - iconSize) / 2
  const scale = iconSize / 8
  const closePath = new Path2D(
    'M4.7 4l2.15-2.15a.5.5 0 0 0-.7-.7L4 3.29 1.85 1.15a.5.5 0 1 0-.7.7L3.29 4 1.15 6.15a.5.5 0 0 0 .7.7L4 4.71l2.15 2.14a.5.5 0 0 0 .7-.7L4.71 4z',
  )
  context.save()
  context.globalAlpha = 0.7
  context.fillStyle = color
  context.translate(x + iconInset, y + iconInset)
  context.scale(scale, scale)
  context.fill(closePath)
  context.restore()
}

export async function createSidebarTabPreviewDataUrl(
  entry: SidebarTabPreviewEntry,
  allTabs: readonly SidebarPreviewTab[],
  options: {
    activeCellId: string | null
    activeTabId: number | null
    height: number
    shape: SidebarTabPreviewShape
    width: number
  },
): Promise<string | undefined> {
  const width = Math.max(1, Math.ceil(options.width))
  const height = Math.max(1, Math.ceil(options.height))
  const canvas = document.createElement('canvas')
  const scale = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  if (!context) return undefined

  context.scale(scale, scale)
  const activeState = { activeCellId: options.activeCellId, activeTabId: options.activeTabId }
  const isActive = isTabSlotEntryActive(entry.leaves, activeState)
  const isDark = document.documentElement.classList.contains('dark')
  const activeBackground = isDark
    ? readCssVariable('--theme-surface-panel', 'rgba(24, 24, 27, 0.94)')
    : '#ffffff'
  const hoverBackground = readCssVariable(
    '--window-c-tab-hover-bg',
    isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.5)',
  )
  const activeTextColor = readCssVariable('--window-c-tab-active-text', isDark ? '#ffffff' : '#000000')
  const inactiveTextColor = readCssVariable('--window-c-tab-inactive-text', isDark ? 'rgba(255, 255, 255, 0.7)' : '#000000')
  const previewRadius = options.shape === 'pinned' ? 10 : SIDEBAR_TAB_GEOMETRY.radius

  context.beginPath()
  context.roundRect(0, 0, width, height, previewRadius)
  context.fillStyle = isActive ? activeBackground : hoverBackground
  context.fill()

  const drawFallbackFavicon = (x: number, y: number, size: number) => {
    context.beginPath()
    context.arc(x + size / 2, y + size / 2, size * 0.38, 0, Math.PI * 2)
    context.fillStyle = isDark ? 'rgba(255, 255, 255, 0.38)' : '#9aa0a6'
    context.fill()
  }

  context.font = '12px system-ui'
  context.fillStyle = isActive ? activeTextColor : inactiveTextColor
  context.textBaseline = 'middle'

  if (options.shape === 'pinned') {
    const faviconSize = 18
    const faviconX = Math.max(0, (width - faviconSize) / 2)
    const faviconY = Math.max(0, (height - faviconSize) / 2)
    const favicon = await loadPreviewFavicon(entry.tab.favicons[0] || '', faviconSize)
    if (favicon) {
      context.drawImage(favicon, faviconX, faviconY, faviconSize, faviconSize)
    } else {
      drawFallbackFavicon(faviconX, faviconY, faviconSize)
    }
  } else if (entry.kind === 'split') {
    const gap = SIDEBAR_TAB_GEOMETRY.splitGap
    const segmentWidth = Math.max(1, (width - gap * (entry.leaves.length - 1)) / entry.leaves.length)
    for (let index = 0; index < entry.leaves.length; index++) {
      const leaf = entry.leaves[index]
      const childTab = allTabs.find((candidate) => candidate.tabId === leaf.tabId)
      const childActive = isTabSlotLeafActive(leaf, activeState)
      const x = index * (segmentWidth + gap)
      if (childActive) {
        context.beginPath()
        context.roundRect(x, 0, segmentWidth, height, 6)
        context.fillStyle = activeBackground
        context.fill()
      }
      const faviconSize = SIDEBAR_TAB_GEOMETRY.splitFaviconSize
      const faviconY = Math.max(0, (height - faviconSize) / 2)
      const isFirstSegment = index === 0
      const focusPaddingLeft = isFirstSegment ? 0 : SIDEBAR_TAB_GEOMETRY.splitFocusPaddingLeft
      const focusPaddingRight = SIDEBAR_TAB_GEOMETRY.splitFocusPaddingRight
      const faviconX = x + focusPaddingLeft + SIDEBAR_TAB_GEOMETRY.splitFaviconX
      const favicon = await loadPreviewFavicon(childTab?.favicons[0] || '', faviconSize)
      if (favicon) {
        context.drawImage(favicon, faviconX, faviconY, faviconSize, faviconSize)
      } else {
        drawFallbackFavicon(faviconX, faviconY, faviconSize)
      }
      context.fillStyle = childActive ? activeTextColor : inactiveTextColor
      const closeX = x + segmentWidth - SIDEBAR_TAB_GEOMETRY.closeSize
      const textX = faviconX + faviconSize + SIDEBAR_TAB_GEOMETRY.splitInnerGap
      const textMaxWidth = Math.max(
        0,
        closeX - textX - focusPaddingRight,
      )
      drawPreviewText(context, getBrowserTabChromeTitle(childTab), textX, height / 2, textMaxWidth)
      drawPreviewCloseGlyph(
        context,
        closeX,
        Math.max(0, (height - SIDEBAR_TAB_GEOMETRY.closeSize) / 2),
        childActive ? activeTextColor : inactiveTextColor,
      )
    }
  } else {
    const faviconSize = SIDEBAR_TAB_GEOMETRY.faviconSize
    const faviconY = Math.max(0, (height - faviconSize) / 2)
    const favicon = await loadPreviewFavicon(entry.tab.favicons[0] || '', faviconSize)
    if (favicon) {
      context.drawImage(favicon, SIDEBAR_TAB_GEOMETRY.faviconX, faviconY, faviconSize, faviconSize)
    } else {
      drawFallbackFavicon(SIDEBAR_TAB_GEOMETRY.faviconX, faviconY, faviconSize)
    }
    context.fillStyle = isActive ? activeTextColor : inactiveTextColor
    const closeX = width - SIDEBAR_TAB_GEOMETRY.paddingX - SIDEBAR_TAB_GEOMETRY.closeSize
    const textMaxWidth = Math.max(0, closeX - SIDEBAR_TAB_GEOMETRY.itemGap - SIDEBAR_TAB_GEOMETRY.textX)
    drawPreviewText(context, getBrowserTabChromeTitle(entry.tab), SIDEBAR_TAB_GEOMETRY.textX, height / 2, textMaxWidth)
    drawPreviewCloseGlyph(
      context,
      closeX,
      Math.max(0, (height - SIDEBAR_TAB_GEOMETRY.closeSize) / 2),
      isActive ? activeTextColor : inactiveTextColor,
    )
  }

  try {
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

export function createSidebarGroupPreviewDataUrl(group: TabGroup) {
  const label = `${group.name} (${group.tabIds.length})`
  const escaped = label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="34" viewBox="0 0 220 34"><rect width="220" height="34" rx="8" fill="rgba(255,255,255,0.86)"/><text x="12" y="21" font-family="system-ui" font-size="12" font-weight="600" fill="#1f2328">${escaped}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export async function captureTabElementDataUrl(
  element: HTMLElement | null,
  options?: { height?: number; width?: number },
): Promise<string | undefined> {
  if (!element) return undefined
  const rect = element.getBoundingClientRect()
  const width = Math.max(1, Math.ceil(options?.width ?? rect.width))
  const height = Math.max(1, Math.ceil(options?.height ?? rect.height))
  const canvas = document.createElement('canvas')
  const scale = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  if (!context) return undefined
  context.scale(scale, scale)
  const styles = window.getComputedStyle(element)
  const radius = Number.parseFloat(styles.borderRadius) || SIDEBAR_TAB_GEOMETRY.radius
  const background = styles.backgroundColor && styles.backgroundColor !== 'rgba(0, 0, 0, 0)'
    ? styles.backgroundColor
    : '#ffffff'

  context.beginPath()
  context.roundRect(0, 0, width, height, radius)
  context.fillStyle = background
  context.fill()

  const drawFallbackFavicon = (x: number, y: number, size: number) => {
    context.beginPath()
    context.arc(x + size / 2, y + size / 2, size * 0.38, 0, Math.PI * 2)
    context.fillStyle = '#9aa0a6'
    context.fill()
  }

  context.font = '12px system-ui'
  context.fillStyle = styles.color || '#1f2328'
  context.textBaseline = 'middle'

  const splitSegments = Array.from(element.querySelectorAll<HTMLElement>('.tabs-sidebar__split-segment'))
  if (splitSegments.length > 0) {
    const gap = SIDEBAR_TAB_GEOMETRY.splitGap
    const segmentWidth = Math.max(1, (width - gap * (splitSegments.length - 1)) / splitSegments.length)
    for (let index = 0; index < splitSegments.length; index++) {
      const segment = splitSegments[index]
      const x = index * (segmentWidth + gap)
      const segmentStyles = window.getComputedStyle(segment)
      const segmentBg = segment.getAttribute('data-active') === 'true'
        ? 'rgba(255, 255, 255, 0.72)'
        : segmentStyles.backgroundColor
      if (segmentBg && segmentBg !== 'rgba(0, 0, 0, 0)' && segmentBg !== 'transparent') {
        context.beginPath()
        context.roundRect(x, 0, segmentWidth, height, 6)
        context.fillStyle = segmentBg
        context.fill()
      }
      const faviconElement = segment.querySelector<HTMLImageElement>('.tabs-sidebar__split-favicon img')
      const faviconSrc = faviconElement?.currentSrc || faviconElement?.src || ''
      const favicon = await loadPreviewFavicon(faviconSrc, 16)
      const faviconSize = SIDEBAR_TAB_GEOMETRY.splitFaviconSize
      const faviconY = Math.max(0, (height - faviconSize) / 2)
      if (favicon) {
        context.drawImage(favicon, x + SIDEBAR_TAB_GEOMETRY.splitFaviconX, faviconY, faviconSize, faviconSize)
      } else {
        drawFallbackFavicon(x + SIDEBAR_TAB_GEOMETRY.splitFaviconX, faviconY, faviconSize)
      }
      const title = segment.querySelector<HTMLElement>('.tabs-sidebar__split-title')?.textContent?.trim() || 'New Tab'
      context.fillStyle = styles.color || '#1f2328'
      const closeX = x + segmentWidth - SIDEBAR_TAB_GEOMETRY.closeSize
      context.fillText(
        title,
        x + SIDEBAR_TAB_GEOMETRY.splitTextX,
        height / 2,
        Math.max(0, closeX - SIDEBAR_TAB_GEOMETRY.splitTextX),
      )
      drawPreviewCloseGlyph(
        context,
        closeX,
        Math.max(0, (height - SIDEBAR_TAB_GEOMETRY.closeSize) / 2),
        styles.color || '#1f2328',
      )
    }
  } else {
    const faviconElement = element.querySelector<HTMLImageElement>('.tabs-sidebar__favicon img')
    const faviconSrc = faviconElement?.currentSrc || faviconElement?.src || ''
    const favicon = await loadPreviewFavicon(faviconSrc, 16)
    const faviconSize = SIDEBAR_TAB_GEOMETRY.faviconSize
    const faviconY = Math.max(0, (height - faviconSize) / 2)
    if (favicon) {
      context.drawImage(favicon, SIDEBAR_TAB_GEOMETRY.faviconX, faviconY, faviconSize, faviconSize)
    } else {
      drawFallbackFavicon(SIDEBAR_TAB_GEOMETRY.faviconX, faviconY, faviconSize)
    }
    const title = element.querySelector<HTMLElement>('.tabs-sidebar__title')?.textContent?.trim() || 'New Tab'
    context.fillStyle = styles.color || '#1f2328'
    const closeX = width - SIDEBAR_TAB_GEOMETRY.paddingX - SIDEBAR_TAB_GEOMETRY.closeSize
    context.fillText(
      title,
      SIDEBAR_TAB_GEOMETRY.textX,
      height / 2,
      Math.max(0, closeX - SIDEBAR_TAB_GEOMETRY.itemGap - SIDEBAR_TAB_GEOMETRY.textX),
    )
    drawPreviewCloseGlyph(
      context,
      closeX,
      Math.max(0, (height - SIDEBAR_TAB_GEOMETRY.closeSize) / 2),
      styles.color || '#1f2328',
    )
  }
  try {
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}
