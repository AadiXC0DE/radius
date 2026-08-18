import { recordSidebarDragPerformanceCounter } from './sidebar-drag-performance.ts'
import {
  SIDEBAR_PINNED_SECTION_PADDING_BOTTOM_PX,
  resolveSidebarPinnedSectionAnchorMarginPx,
} from './sidebar-pinned-section-layout.ts'
import type {
  PreparedSidebarPinnedTargetTable,
  SidebarPinnedTargetClientRect,
} from './sidebar-pinned-section-layout.ts'

export type SidebarPinnedRuntimeEntry = {
  leaves: readonly { tabId: number }[]
  slotId: string
}

export type SidebarPinnedRuntimePreviewState = {
  draggedTabId: number
  sourcePinned: boolean
  targetIndex: number
}

export type SidebarPinnedRuntimeTransformCommand = {
  sectionMarginBottomPx: number | null
  sectionMinHeightPx: number | null
  transforms: ReadonlyMap<string, string>
  widths: ReadonlyMap<string, number>
}

const PINNED_RUNTIME_TRANSITION =
  'transform 150ms var(--sidebar-motion-ease, cubic-bezier(0.22, 1, 0.36, 1))'
const PINNED_RUNTIME_IDENTITY_TRANSFORM = 'translate3d(0px, 0px, 0)'
const PINNED_RUNTIME_CLEANUP_DELAY_MS = 180

function framePx(value: number): string {
  return `${Math.round(value * 100) / 100}px`
}

function transformBetween(
  baseRect: SidebarPinnedTargetClientRect,
  targetRect: SidebarPinnedTargetClientRect,
): string | null {
  const dx = targetRect.left - baseRect.left
  const dy = targetRect.top - baseRect.top
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null
  return `translate3d(${framePx(dx)}, ${framePx(dy)}, 0)`
}

function clampTargetIndex(value: number, max: number): number {
  return Math.max(0, Math.min(max, Math.floor(value)))
}

function pinnedRuntimeElementKey(slotId: string): string {
  return `pinned:${slotId}`
}

function shouldAnimatePinnedRuntimeTransform(): boolean {
  if (typeof window === 'undefined') return true
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function applyPinnedRuntimeSectionMinHeight(
  sectionElement: HTMLElement | null | undefined,
  section: {
    marginBottomPx: number | null
    minHeightPx: number | null
  },
) {
  if (!sectionElement) return
  if (section.minHeightPx === null && section.marginBottomPx === null) {
    if (sectionElement.dataset.sidebarPinnedRuntimeSection !== 'true') return
    sectionElement.style.removeProperty('min-height')
    sectionElement.style.removeProperty('margin-bottom')
    delete sectionElement.dataset.sidebarPinnedRuntimeSection
    return
  }
  sectionElement.dataset.sidebarPinnedRuntimeSection = 'true'
  if (section.minHeightPx === null) {
    sectionElement.style.removeProperty('min-height')
  } else {
    sectionElement.style.setProperty('min-height', `${Math.round(section.minHeightPx * 100) / 100}px`)
  }
  if (section.marginBottomPx === null) {
    sectionElement.style.removeProperty('margin-bottom')
  } else {
    sectionElement.style.setProperty('margin-bottom', `${Math.round(section.marginBottomPx * 100) / 100}px`)
  }
}

function clearPinnedRuntimeTransform(element: HTMLElement) {
  if (element.dataset.sidebarPinnedRuntimeTransform !== 'true') return
  // Removing both inline properties at once exposes the tile's stylesheet
  // transform transition, which keeps compositing the old drag translation
  // against the newly committed grid position. Resolve the identity style
  // with transitions disabled before returning transition ownership to CSS.
  for (const animation of element.getAnimations?.() ?? []) {
    animation.cancel()
  }
  element.style.setProperty('transition', 'none', 'important')
  element.style.removeProperty('transform')
  void window.getComputedStyle(element).transform
  element.style.removeProperty('transition')
  element.style.removeProperty('transform-origin')
  element.style.removeProperty('will-change')
  element.style.removeProperty('width')
  delete element.dataset.sidebarPinnedRuntimeCleanupToken
  delete element.dataset.sidebarPinnedRuntimeTransform
}

function applyPinnedRuntimeTransform(
  element: HTMLElement,
  transform: string,
  widthPx: number | null,
) {
  delete element.dataset.sidebarPinnedRuntimeCleanupToken
  element.dataset.sidebarPinnedRuntimeTransform = 'true'
  element.style.setProperty('transform-origin', 'top left')
  element.style.setProperty('will-change', 'transform')
  if (widthPx === null) {
    element.style.removeProperty('width')
  } else {
    element.style.setProperty('width', `${Math.round(widthPx * 100) / 100}px`)
  }
  if (shouldAnimatePinnedRuntimeTransform()) {
    element.style.setProperty('transition', PINNED_RUNTIME_TRANSITION, 'important')
  } else {
    element.style.removeProperty('transition')
  }
  element.style.transform = transform
}

function releasePinnedRuntimeTransform(element: HTMLElement) {
  if (element.dataset.sidebarPinnedRuntimeTransform !== 'true') {
    clearPinnedRuntimeTransform(element)
    return
  }
  if (!shouldAnimatePinnedRuntimeTransform()) {
    clearPinnedRuntimeTransform(element)
    return
  }
  const cleanupToken = `${Date.now()}:${Math.random()}`
  element.dataset.sidebarPinnedRuntimeCleanupToken = cleanupToken
  element.style.setProperty('will-change', 'transform')
  element.style.setProperty('transition', PINNED_RUNTIME_TRANSITION, 'important')
  element.style.transform = PINNED_RUNTIME_IDENTITY_TRANSFORM
  if (typeof window === 'undefined') return
  window.setTimeout(() => {
    if (element.dataset.sidebarPinnedRuntimeCleanupToken !== cleanupToken) return
    clearPinnedRuntimeTransform(element)
  }, PINNED_RUNTIME_CLEANUP_DELAY_MS)
}

function getTargetRect(
  table: PreparedSidebarPinnedTargetTable,
  index: number,
): SidebarPinnedTargetClientRect | null {
  return table.targets[index]?.rect ?? null
}

function resolvePreviewSectionMinHeightPx(table: PreparedSidebarPinnedTargetTable): number {
  const finalTarget = table.targets.at(-1)
  if (!finalTarget) return 0
  return finalTarget.rect.top - table.zoneRect.top +
    finalTarget.rect.height +
    SIDEBAR_PINNED_SECTION_PADDING_BOTTOM_PX
}

export function buildSidebarPinnedRuntimeTransformCommand({
  currentTable,
  entries,
  preview,
  previewTable,
}: {
  currentTable: PreparedSidebarPinnedTargetTable | null
  entries: readonly SidebarPinnedRuntimeEntry[]
  preview: SidebarPinnedRuntimePreviewState
  previewTable: PreparedSidebarPinnedTargetTable | null
}): SidebarPinnedRuntimeTransformCommand | null {
  if (!currentTable || !previewTable) return null
  if (entries.length === 0) return null
  if (currentTable.nextPinnedCount !== entries.length) return null

  const transforms = new Map<string, string>()
  const widths = new Map<string, number>()

  if (!preview.sourcePinned) {
    if (previewTable.sourcePinned) return null
    if (previewTable.nextPinnedCount !== entries.length + 1) return null

    const targetIndex = clampTargetIndex(preview.targetIndex, entries.length)
    for (let index = 0; index < entries.length; index += 1) {
      const previewIndex = index >= targetIndex ? index + 1 : index
      const baseRect = getTargetRect(currentTable, index)
      const targetRect = getTargetRect(previewTable, previewIndex)
      if (!baseRect || !targetRect) return null

      const transform = transformBetween(baseRect, targetRect)
      const itemKey = pinnedRuntimeElementKey(entries[index].slotId)
      if (transform) transforms.set(itemKey, transform)
      if (Math.abs(targetRect.width - baseRect.width) >= 0.5) {
        widths.set(itemKey, targetRect.width)
      }
    }

    return {
      sectionMarginBottomPx: resolveSidebarPinnedSectionAnchorMarginPx(previewTable.rowCount),
      sectionMinHeightPx: resolvePreviewSectionMinHeightPx(previewTable),
      transforms,
      widths,
    }
  }

  if (previewTable.nextPinnedCount !== entries.length) return null
  const sourceIndex = entries.findIndex((entry) =>
    entry.leaves.some((leaf) => leaf.tabId === preview.draggedTabId),
  )
  if (sourceIndex < 0) return null

  const targetIndex = clampTargetIndex(preview.targetIndex, entries.length - 1)
  for (let index = 0; index < entries.length; index += 1) {
    if (index === sourceIndex) continue
    const compactIndex = index < sourceIndex ? index : index - 1
    const previewIndex = compactIndex >= targetIndex ? compactIndex + 1 : compactIndex
    const baseRect = getTargetRect(currentTable, index)
    const targetRect = getTargetRect(previewTable, previewIndex)
    if (!baseRect || !targetRect) return null

    const transform = transformBetween(baseRect, targetRect)
    if (!transform) continue
    transforms.set(pinnedRuntimeElementKey(entries[index].slotId), transform)
  }

  return {
    sectionMarginBottomPx: resolveSidebarPinnedSectionAnchorMarginPx(previewTable.rowCount),
    sectionMinHeightPx: null,
    transforms,
    widths,
  }
}

export function applySidebarPinnedRuntimeTransformCommandFrame(
  command: SidebarPinnedRuntimeTransformCommand,
  itemElements: ReadonlyMap<string, HTMLElement>,
  previousTransforms: Map<string, string>,
  sectionElement?: HTMLElement | null,
): Map<string, string> {
  const nextTransforms = new Map<string, string>()
  applyPinnedRuntimeSectionMinHeight(sectionElement, {
    marginBottomPx: command.sectionMarginBottomPx,
    minHeightPx: command.sectionMinHeightPx,
  })

  const itemKeys = new Set([...command.transforms.keys(), ...command.widths.keys()])
  for (const itemKey of itemKeys) {
    const element = itemElements.get(itemKey)
    if (!element) continue
    const transform = command.transforms.get(itemKey) ?? PINNED_RUNTIME_IDENTITY_TRANSFORM
    nextTransforms.set(itemKey, transform)
    const widthPx = command.widths.get(itemKey) ?? null
    const width = widthPx === null ? '' : `${Math.round(widthPx * 100) / 100}px`
    if (
      previousTransforms.get(itemKey) === transform &&
      element.style.width === width
    ) continue
    applyPinnedRuntimeTransform(element, transform, widthPx)
    recordSidebarDragPerformanceCounter('runtimeTransformWrites')
  }

  for (const [itemKey] of previousTransforms) {
    if (nextTransforms.has(itemKey)) continue
    const element = itemElements.get(itemKey)
    if (!element) continue
    releasePinnedRuntimeTransform(element)
    recordSidebarDragPerformanceCounter('runtimeTransformClears')
  }

  return nextTransforms
}

export function clearSidebarPinnedRuntimeTransformCommandFrame(
  itemElements: ReadonlyMap<string, HTMLElement>,
  transforms: Map<string, string>,
  sectionElement?: HTMLElement | null,
) {
  applyPinnedRuntimeSectionMinHeight(sectionElement, {
    marginBottomPx: null,
    minHeightPx: null,
  })
  for (const [itemKey] of transforms) {
    const element = itemElements.get(itemKey)
    if (!element) continue
    clearPinnedRuntimeTransform(element)
    recordSidebarDragPerformanceCounter('runtimeTransformClears')
  }
  for (const element of itemElements.values()) {
    if (element.dataset.sidebarPinnedRuntimeTransform !== 'true') continue
    clearPinnedRuntimeTransform(element)
  }
  transforms.clear()
}
