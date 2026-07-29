import { useLayoutEffect, useRef } from 'react'

import { recordSidebarDragPerformanceCounter } from '../lib/sidebar-drag-performance.ts'
import type { SidebarRuntimeTransformCommand } from '../lib/sidebar-drag-transaction.ts'
import type { SidebarRowTransformProjection } from '../lib/sidebar-layout-model.ts'

function projectionTranslateY(y: number): string {
  return `translate3d(0, ${Math.round(y * 100) / 100}px, 0)`
}

const RUNTIME_PROJECTION_TRANSITION =
  'transform 150ms var(--sidebar-motion-ease, cubic-bezier(0.22, 1, 0.36, 1))'
const RUNTIME_PROJECTION_IDENTITY_TRANSFORM = 'translate3d(0, 0px, 0)'
const RUNTIME_PROJECTION_CLEANUP_DELAY_MS = 180

function shouldAnimateRuntimeProjectionTransform(): boolean {
  if (typeof window === 'undefined') return true
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function clearProjectionTransform(element: HTMLElement) {
  if (element.dataset.sidebarProjectionTransform !== 'true') return
  // A running transform transition survives a plain inline-style removal and
  // keeps hit testing at the old projected position. Resolve identity with
  // transition ownership disabled before returning the row to stylesheet CSS.
  for (const animation of element.getAnimations?.() ?? []) {
    animation.cancel()
  }
  element.style.setProperty('transition', 'none', 'important')
  element.style.removeProperty('transform')
  if (typeof window !== 'undefined') {
    void window.getComputedStyle(element).transform
  }
  element.style.removeProperty('transition')
  element.style.removeProperty('will-change')
  delete element.dataset.sidebarProjectionCleanupToken
  delete element.dataset.sidebarProjectionTransform
  delete element.dataset.sidebarRuntimeProjectionTransform
}

function applyRuntimeProjectionTransform(
  element: HTMLElement,
  transform: string,
  animate: boolean,
) {
  delete element.dataset.sidebarProjectionCleanupToken
  element.dataset.sidebarProjectionTransform = 'true'
  element.dataset.sidebarRuntimeProjectionTransform = 'true'
  element.style.setProperty('will-change', 'transform')
  if (animate && shouldAnimateRuntimeProjectionTransform()) {
    element.style.setProperty('transition', RUNTIME_PROJECTION_TRANSITION, 'important')
  } else {
    for (const animation of element.getAnimations?.() ?? []) {
      animation.cancel()
    }
    element.style.setProperty('transition', 'none', 'important')
  }
  element.style.transform = transform
}

function releaseRuntimeProjectionTransform(element: HTMLElement, animate: boolean) {
  if (element.dataset.sidebarRuntimeProjectionTransform !== 'true') {
    clearProjectionTransform(element)
    return
  }
  if (!animate || !shouldAnimateRuntimeProjectionTransform()) {
    clearProjectionTransform(element)
    return
  }
  const cleanupToken = `${Date.now()}:${Math.random()}`
  element.dataset.sidebarProjectionCleanupToken = cleanupToken
  element.style.setProperty('will-change', 'transform')
  element.style.setProperty('transition', RUNTIME_PROJECTION_TRANSITION, 'important')
  element.style.transform = RUNTIME_PROJECTION_IDENTITY_TRANSFORM
  if (typeof window === 'undefined') return
  window.setTimeout(() => {
    if (element.dataset.sidebarProjectionCleanupToken !== cleanupToken) return
    clearProjectionTransform(element)
  }, RUNTIME_PROJECTION_CLEANUP_DELAY_MS)
}

export function applySidebarRowTransformProjectionFrame(
  projection: SidebarRowTransformProjection,
  rowElements: ReadonlyMap<string, HTMLElement>,
  previousRowKeys: Set<string>,
): Set<string> {
  const nextRowKeys = new Set<string>()

  for (const [rowKey, transform] of projection.transforms) {
    const element = rowElements.get(rowKey)
    if (!element) continue
    element.dataset.sidebarProjectionTransform = 'true'
    element.style.setProperty('will-change', 'transform')
    element.style.transform = projectionTranslateY(transform.y)
    nextRowKeys.add(rowKey)
  }

  for (const rowKey of previousRowKeys) {
    if (nextRowKeys.has(rowKey)) continue
    const element = rowElements.get(rowKey)
    if (element) clearProjectionTransform(element)
  }

  return nextRowKeys
}

export function clearSidebarRowTransformProjectionFrame(
  rowElements: ReadonlyMap<string, HTMLElement>,
  rowKeys: Set<string>,
) {
  for (const rowKey of rowKeys) {
    const element = rowElements.get(rowKey)
    if (element) clearProjectionTransform(element)
  }
  rowKeys.clear()
}

export function applySidebarRuntimeTransformCommandFrame(
  command: SidebarRuntimeTransformCommand,
  rowElements: ReadonlyMap<string, HTMLElement>,
  previousTransforms: Map<string, string>,
  options: { animate?: boolean } = {},
): Map<string, string> {
  const animate = options.animate ?? true
  const nextTransforms = new Map<string, string>()

  for (const [rowKey, transform] of command.transforms) {
    const element = rowElements.get(rowKey)
    if (!element) continue
    nextTransforms.set(rowKey, transform)
    if (previousTransforms.get(rowKey) === transform) continue
    applyRuntimeProjectionTransform(element, transform, animate)
    recordSidebarDragPerformanceCounter('runtimeTransformWrites')
  }

  for (const [rowKey] of previousTransforms) {
    if (nextTransforms.has(rowKey)) continue
    const element = rowElements.get(rowKey)
    if (!element) continue
    releaseRuntimeProjectionTransform(element, animate)
    recordSidebarDragPerformanceCounter('runtimeTransformClears')
  }

  return nextTransforms
}

export function clearSidebarRuntimeTransformCommandFrame(
  rowElements: ReadonlyMap<string, HTMLElement>,
  transforms: Map<string, string>,
) {
  for (const [rowKey] of transforms) {
    const element = rowElements.get(rowKey)
    if (!element) continue
    clearProjectionTransform(element)
    recordSidebarDragPerformanceCounter('runtimeTransformClears')
  }
  for (const element of rowElements.values()) {
    if (element.dataset.sidebarRuntimeProjectionTransform !== 'true') continue
    clearProjectionTransform(element)
  }
  transforms.clear()
}

export function useSidebarRowTransformProjection({
  projection,
  rowElementsRef,
}: {
  projection: SidebarRowTransformProjection
  rowElementsRef: { current: Map<string, HTMLElement> }
}) {
  const projectedRowKeysRef = useRef(new Set<string>())

  useLayoutEffect(() => {
    projectedRowKeysRef.current = applySidebarRowTransformProjectionFrame(
      projection,
      rowElementsRef.current,
      projectedRowKeysRef.current,
    )
  }, [projection, rowElementsRef])

  useLayoutEffect(() => {
    const rowElements = rowElementsRef.current
    return () => {
      clearSidebarRowTransformProjectionFrame(rowElements, projectedRowKeysRef.current)
    }
  }, [rowElementsRef])
}
