import { useLayoutEffect, useRef } from 'react'

import type {
  HorizontalLayoutSnapshot,
} from '../lib/horizontal-layout-model.ts'
import {
  planHorizontalMeasuredMotion,
  resolveHorizontalGroupSurfaceStartFromVisual,
  type HorizontalGroupSurfaceMotionCommand,
  type HorizontalMeasuredMotionSnapshot,
  type HorizontalMotionCommand,
  type HorizontalMotionContext,
  type HorizontalMotionRect,
} from '../lib/horizontal-motion-model.ts'
import type { GroupedTabRenderItem } from '../groups/tab-groups.ts'
import { recordBenchmarkDuration } from '../lib/benchmark-diagnostics.ts'

type HorizontalMotionElement = Pick<HTMLElement, 'animate' | 'getBoundingClientRect' | 'style'>

export type HorizontalActiveMotion = {
  animation: Animation
  element: Pick<HTMLElement, 'style'>
  renderKey: string
}

type HorizontalSlotElementsRef = {
  current: Map<string, HorizontalMotionElement>
}

type HorizontalGroupSurfaceElementsRef = {
  current: Map<string, HorizontalMotionElement>
}

type HorizontalMeasuredMotionRenderItem<TabEntry> =
  | GroupedTabRenderItem<TabEntry>
  | { kind: 'phantom' }

function domRectToMotionRect(rect: DOMRect): HorizontalMotionRect {
  return {
    height: rect.height,
    left: rect.left,
    top: rect.top,
    width: rect.width,
  }
}

function resolveInterruptedSurfaceStart(
  element: Pick<HTMLElement, 'getBoundingClientRect'>,
  anchor: HorizontalGroupSurfaceMotionCommand['anchor'],
): HorizontalGroupSurfaceMotionCommand['from'] | null {
  if (!(element instanceof HTMLElement) || !element.parentElement) return null
  return resolveHorizontalGroupSurfaceStartFromVisual({
    anchor,
    base: domRectToMotionRect(element.parentElement.getBoundingClientRect()),
    visual: domRectToMotionRect(element.getBoundingClientRect()),
  })
}

function translate(point: { x: number; y: number }): string {
  return `translate3d(${point.x}px, ${point.y}px, 0)`
}

function surfaceTransform(point: { x: number }): string {
  return `translate3d(${point.x}px, 0, 0)`
}

function readTransformOffset(element: Pick<HTMLElement, 'getBoundingClientRect'>): { x: number; y: number } {
  if (
    typeof window === 'undefined' ||
    typeof DOMMatrixReadOnly === 'undefined' ||
    !(element instanceof HTMLElement)
  ) {
    return { x: 0, y: 0 }
  }
  const transform = window.getComputedStyle(element).transform
  if (!transform || transform === 'none') return { x: 0, y: 0 }
  const matrix = new DOMMatrixReadOnly(transform)
  return { x: matrix.m41, y: matrix.m42 }
}

function readRect(
  element: Pick<HTMLElement, 'getBoundingClientRect'>,
  ancestorTransformOffset: { x: number; y: number } = { x: 0, y: 0 },
): HorizontalMotionRect {
  const rect = element.getBoundingClientRect()
  const transformOffset = readTransformOffset(element)
  // WAAPI transforms affect getBoundingClientRect(); the motion model needs layout coordinates.
  return {
    height: rect.height,
    left: rect.left - transformOffset.x - ancestorTransformOffset.x,
    top: rect.top - transformOffset.y - ancestorTransformOffset.y,
    width: rect.width,
  }
}

function cleanupHorizontalMotionElement(element: Pick<HTMLElement, 'style'>) {
  element.style.removeProperty('transform')
  element.style.removeProperty('will-change')
}

function cleanupHorizontalSurfaceElement(element: Pick<HTMLElement, 'style'>) {
  cleanupHorizontalMotionElement(element)
  element.style.removeProperty('border-radius')
  element.style.removeProperty('left')
  element.style.removeProperty('right')
  element.style.removeProperty('transform-origin')
  element.style.removeProperty('width')
}

function cancelMotionAnimation(
  motionKey: string,
  activeAnimations: Map<string, HorizontalActiveMotion>,
  cleanup: (element: Pick<HTMLElement, 'style'>) => void = cleanupHorizontalMotionElement,
) {
  const existing = activeAnimations.get(motionKey)
  if (!existing) return
  existing.animation.cancel()
  cleanup(existing.element)
  activeAnimations.delete(motionKey)
}

export function buildHorizontalMeasuredMotionSnapshot<TabEntry>(
  input: {
    getTabId: (entry: TabEntry) => number
    getTabIds: (entry: TabEntry) => readonly number[]
    groupSurfaceElementsRef: HorizontalGroupSurfaceElementsRef
    leadingItemsWithPhantom?: readonly HorizontalMeasuredMotionRenderItem<TabEntry>[]
    layout: HorizontalLayoutSnapshot<TabEntry>
    slotElementsRef: HorizontalSlotElementsRef
  },
): HorizontalMeasuredMotionSnapshot {
  const slots: HorizontalMeasuredMotionSnapshot['slots'] = []
  const groupSurfaces: HorizontalMeasuredMotionSnapshot['groupSurfaces'] = []
  const addedTabKeys = new Set<string>()

  const addTabSlot = (
    entry: TabEntry,
    groupId: string | null,
    ancestorTransformOffset: { x: number; y: number } = { x: 0, y: 0 },
  ) => {
    const tabId = input.getTabId(entry)
    const key = `tab:${tabId}`
    if (addedTabKeys.has(key)) return
    const element = input.slotElementsRef.current.get(key)
    if (!element) return
    addedTabKeys.add(key)
    slots.push({
      groupId,
      motionKey: key,
      rect: readRect(element, ancestorTransformOffset),
      renderKey: key,
      slotKey: key,
      slotKind: 'tab',
      tabIds: input.getTabIds(entry),
    })
  }

  const addRenderItem = (item: HorizontalMeasuredMotionRenderItem<TabEntry>) => {
    if (item.kind === 'phantom') {
      const element = input.slotElementsRef.current.get('phantom')
      if (!element) return
      slots.push({
        motionKey: 'phantom',
        rect: readRect(element),
        renderKey: 'phantom',
        slotKey: 'phantom',
        slotKind: 'phantom',
        tabIds: [],
      })
      return
    }

    if (item.kind === 'group') {
      const key = `group:${item.group.id}`
      const element = input.slotElementsRef.current.get(key)
      const groupTransformOffset = element ? readTransformOffset(element) : { x: 0, y: 0 }
      if (element) {
        const rect = readRect(element)
        slots.push({
          groupId: item.group.id,
          motionKey: key,
          rect,
          renderKey: key,
          slotKey: key,
          slotKind: 'group',
          tabIds: item.group.tabIds,
        })
        if (input.groupSurfaceElementsRef.current.has(key)) {
          groupSurfaces.push({
            groupId: item.group.id,
            rect,
            surfaceKey: key,
          })
        }
      }
      for (const entry of item.tabs) {
        addTabSlot(entry, item.group.id, groupTransformOffset)
      }
      return
    }

    addTabSlot(item.entry, item.group?.id ?? null)
  }

  for (const item of input.leadingItemsWithPhantom ?? []) {
    addRenderItem(item)
  }
  for (const item of input.layout.groupedItemsWithPhantom) {
    addRenderItem(item)
  }

  return { groupSurfaces, slots }
}

export function applyHorizontalMotionCommands(
  commands: readonly HorizontalMotionCommand[],
  elementsBySlotKey: ReadonlyMap<string, Pick<HTMLElement, 'animate' | 'style'>>,
  activeAnimations: Map<string, HorizontalActiveMotion>,
) {
  for (const command of commands) {
    if (command.kind === 'hold') {
      if (command.reason === 'stable') {
        continue
      }
      cancelMotionAnimation(command.motionKey, activeAnimations)
      const element = elementsBySlotKey.get(command.slotKey)
      if (element) cleanupHorizontalMotionElement(element)
      continue
    }

    const element = elementsBySlotKey.get(command.slotKey)
    if (!element) {
      cancelMotionAnimation(command.motionKey, activeAnimations)
      continue
    }

    cancelMotionAnimation(command.motionKey, activeAnimations)

    const fromOpacity = command.kind === 'enter' ? command.initialOpacity : 1
    const toOpacity = command.kind === 'exit' ? command.finalOpacity : 1
    element.style.setProperty('will-change', 'transform, opacity')
    const animation = element.animate(
      [
        {
          opacity: fromOpacity,
          transform: translate(command.from),
        },
        {
          opacity: toOpacity,
          transform: translate(command.to),
        },
      ],
      {
        duration: command.durationMs,
        easing: command.easing,
        fill: 'none',
      },
    )
    activeAnimations.set(command.motionKey, {
      animation,
      element,
      renderKey: command.renderKey,
    })
    void animation.finished
      .catch(() => {})
      .then(() => {
        if (activeAnimations.get(command.motionKey)?.animation !== animation) return
        activeAnimations.delete(command.motionKey)
        cleanupHorizontalMotionElement(element)
      })
  }
}

export function applyHorizontalGroupSurfaceMotionCommands(
  commands: readonly HorizontalGroupSurfaceMotionCommand[],
  elementsBySurfaceKey: ReadonlyMap<string, HorizontalMotionElement>,
  activeAnimations: Map<string, HorizontalActiveMotion>,
) {
  for (const command of commands) {
    const element = elementsBySurfaceKey.get(command.surfaceKey)
    const motionKey = `surface:${command.groupId}`
    if (!element) {
      cancelMotionAnimation(motionKey, activeAnimations, cleanupHorizontalSurfaceElement)
      continue
    }

    const interruptedStart = activeAnimations.has(motionKey)
      ? resolveInterruptedSurfaceStart(element, command.anchor)
      : null

    cancelMotionAnimation(motionKey, activeAnimations, cleanupHorizontalSurfaceElement)

    element.style.setProperty('left', command.anchor === 'left' ? '0' : 'auto')
    element.style.setProperty('right', command.anchor === 'right' ? '0' : 'auto')
    element.style.setProperty('width', `${command.to.width}px`)
    element.style.setProperty('transform-origin', `${command.anchor} center`)
    element.style.setProperty('will-change', 'transform, width')
    const animation = element.animate(
      [
        {
          transform: surfaceTransform(interruptedStart ?? command.from),
          width: `${(interruptedStart ?? command.from).width}px`,
        },
        {
          transform: surfaceTransform(command.to),
          width: `${command.to.width}px`,
        },
      ],
      {
        duration: command.durationMs,
        easing: command.easing,
        fill: 'none',
      },
    )
    activeAnimations.set(motionKey, {
      animation,
      element,
      renderKey: command.surfaceKey,
    })
    void animation.finished
      .catch(() => {})
      .then(() => {
        if (activeAnimations.get(motionKey)?.animation !== animation) return
        activeAnimations.delete(motionKey)
        cleanupHorizontalSurfaceElement(element)
      })
  }
}

export function useHorizontalMotionController<TabEntry>(
  input: {
    context?: HorizontalMotionContext
    getTabId: (entry: TabEntry) => number
    getTabIds: (entry: TabEntry) => readonly number[]
    groupSurfaceElementsRef: HorizontalGroupSurfaceElementsRef
    leadingItemsWithPhantom?: readonly HorizontalMeasuredMotionRenderItem<TabEntry>[]
    layout: HorizontalLayoutSnapshot<TabEntry>
    slotElementsRef: HorizontalSlotElementsRef
  },
) {
  const previousLayoutRef = useRef<HorizontalMeasuredMotionSnapshot | null>(null)
  const activeSlotAnimationsRef = useRef(new Map<string, HorizontalActiveMotion>())
  const activeSurfaceAnimationsRef = useRef(new Map<string, HorizontalActiveMotion>())

  useLayoutEffect(() => {
    const startedAtMs = window.performance.now()
    const previous = previousLayoutRef.current
    const next = buildHorizontalMeasuredMotionSnapshot(input)
    const plan = planHorizontalMeasuredMotion(previous, next, input.context)
    previousLayoutRef.current = next

    applyHorizontalMotionCommands(
      plan.commands,
      input.slotElementsRef.current,
      activeSlotAnimationsRef.current,
    )
    applyHorizontalGroupSurfaceMotionCommands(
      plan.groupSurfaces,
      input.groupSurfaceElementsRef.current,
      activeSurfaceAnimationsRef.current,
    )
    recordBenchmarkDuration('horizontalMotion.layoutEffect', startedAtMs, {
      slotCount: next.slots.length,
      groupSurfaceCount: next.groupSurfaces.length,
      commandCount: plan.commands.length,
      groupSurfaceCommandCount: plan.groupSurfaces.length,
    })
  }, [input])

  useLayoutEffect(() => {
    const activeSlotAnimations = activeSlotAnimationsRef.current
    const activeSurfaceAnimations = activeSurfaceAnimationsRef.current
    return () => {
      for (const animation of activeSlotAnimations.values()) {
        animation.animation.cancel()
        cleanupHorizontalMotionElement(animation.element)
      }
      activeSlotAnimations.clear()
      for (const animation of activeSurfaceAnimations.values()) {
        animation.animation.cancel()
        cleanupHorizontalSurfaceElement(animation.element)
      }
      activeSurfaceAnimations.clear()
    }
  }, [])
}
