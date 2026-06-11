import { useLayoutEffect, useRef } from 'react'

import type { SidebarLayoutSnapshot } from '../lib/sidebar-layout-model.ts'
import { recordSidebarDragPerformanceCounter } from '../lib/sidebar-drag-performance.ts'
import {
  planSidebarMotion,
  SIDEBAR_MOTION_DEFAULTS,
  type SidebarMotionCommand,
  type SidebarMotionContext,
  type SidebarMotionPlan,
} from '../lib/sidebar-motion-model.ts'
import { logSidebarDragDebugAlways } from '../lib/sidebar-drag-debug-log.ts'

type SidebarMotionElement = Pick<HTMLElement, 'animate' | 'dataset' | 'style'>
export type SidebarActiveMotion = {
  animation: Animation
  element: SidebarMotionElement
  renderKey: string
}

export type SidebarMeasuredVerticalMotionCommand = {
  durationMs: number
  easing: string
  from: { x: 0; y: number }
  kind: 'move'
  motionKey: string
  to: { x: 0; y: 0 }
}

export type SidebarMotionTraceFrame<TabEntry extends { slotId: string }> = {
  appliedMotionKeys: string[]
  appliedRowKeys: string[]
  context: SidebarMotionContext | undefined
  next: SidebarLayoutSnapshot<TabEntry>
  plan: SidebarMotionPlan
  previous: SidebarLayoutSnapshot<TabEntry> | null
}

function translate(point: { x: number; y: number }): string {
  return `translate3d(${point.x}px, ${point.y}px, 0)`
}

function summarizeSidebarMotionCommand(command: SidebarMotionCommand) {
  return {
    fromY: command.kind === 'hold' ? null : command.from.y,
    kind: command.kind,
    motionKey: command.motionKey,
    reason: command.kind === 'exit' || command.kind === 'hold' ? command.reason : null,
    renderKey: command.renderKey,
    rowKey: command.rowKey,
    rowKind: command.rowKind,
    toY: command.kind === 'hold' ? null : command.to.y,
  }
}

function cleanupSidebarMotionElement(
  element: SidebarMotionElement,
  options?: { preserveRuntimeProjectionTransform?: boolean },
) {
  if (
    options?.preserveRuntimeProjectionTransform === true &&
    element.dataset.sidebarRuntimeProjectionTransform === 'true'
  ) {
    element.style.removeProperty('opacity')
    return
  }
  element.style.removeProperty('transform')
  element.style.removeProperty('opacity')
  element.style.removeProperty('will-change')
}

export function cancelSidebarMotionAnimations(
  activeAnimations: Map<string, SidebarActiveMotion>,
) {
  for (const animation of activeAnimations.values()) {
    animation.animation.cancel()
    cleanupSidebarMotionElement(animation.element)
  }
  activeAnimations.clear()
}

function cancelMotionAnimation(
  motionKey: string,
  activeAnimations: Map<string, SidebarActiveMotion>,
) {
  const existing = activeAnimations.get(motionKey)
  if (!existing) return
  existing.animation.cancel()
  cleanupSidebarMotionElement(existing.element)
  activeAnimations.delete(motionKey)
}

export function applySidebarMotionCommands(
  commands: readonly SidebarMotionCommand[],
  elementsByRowKey: ReadonlyMap<string, SidebarMotionElement>,
  activeAnimations: Map<string, SidebarActiveMotion>,
) {
  for (const command of commands) {
    if (command.kind === 'hold') {
      if (command.reason === 'stable') {
        continue
      }
      cancelMotionAnimation(command.motionKey, activeAnimations)
      const element = elementsByRowKey.get(command.rowKey)
      if (element) cleanupSidebarMotionElement(element)
      continue
    }

    const element = elementsByRowKey.get(command.rowKey)
    if (!element) {
      cancelMotionAnimation(command.motionKey, activeAnimations)
      continue
    }

    cancelMotionAnimation(command.motionKey, activeAnimations)

    const fromOpacity = command.kind === 'enter' ? command.initialOpacity : 1
    const toOpacity = command.kind === 'exit' ? command.finalOpacity : 1
    element.style.setProperty('will-change', 'transform, opacity')
    recordSidebarDragPerformanceCounter('waapiAnimationsStarted')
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
        cleanupSidebarMotionElement(element)
      })
  }
}

export function shouldTraceSidebarMotion(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem('browser-shell:sidebar-motion-trace') === '1'
  } catch {
    return false
  }
}

export function planSidebarMeasuredVerticalMotion(input: {
  durationMs?: number
  easing?: string
  motionKey: string
  nextTop: number | null
  previousTop: number | null
}): SidebarMeasuredVerticalMotionCommand | null {
  if (input.previousTop === null || input.nextTop === null) return null
  const y = input.previousTop - input.nextTop
  if (Math.abs(y) < SIDEBAR_MOTION_DEFAULTS.epsilonPx) return null

  return {
    durationMs: input.durationMs ?? SIDEBAR_MOTION_DEFAULTS.durationMs,
    easing: input.easing ?? SIDEBAR_MOTION_DEFAULTS.easing,
    from: { x: 0, y },
    kind: 'move',
    motionKey: input.motionKey,
    to: { x: 0, y: 0 },
  }
}

export function traceSidebarMotionFrame<TabEntry extends { slotId: string }>(
  frame: SidebarMotionTraceFrame<TabEntry>,
) {
  if (!shouldTraceSidebarMotion()) return
  console.debug('[browser-shell] sidebar motion frame', {
    appliedMotionKeys: frame.appliedMotionKeys,
    appliedRowKeys: frame.appliedRowKeys,
    context: frame.context ?? null,
    nextRows: frame.next.rows.map((row) => ({
      key: row.key,
      kind: row.kind,
      layout: row.layout,
      motionKey: row.motionKey,
      renderKey: row.renderKey,
    })),
    plan: frame.plan,
    previousRows: frame.previous?.rows.map((row) => ({
      key: row.key,
      kind: row.kind,
      layout: row.layout,
      motionKey: row.motionKey,
      renderKey: row.renderKey,
    })) ?? null,
  })
}

export function useSidebarMotionController<TabEntry extends { slotId: string }>(
  input: {
    containerRef?: { current: HTMLElement | null }
    context?: SidebarMotionContext
    enabled?: boolean
    layout: SidebarLayoutSnapshot<TabEntry>
    rowElementsRef: { current: Map<string, HTMLElement> }
  },
) {
  const previousLayoutRef = useRef<SidebarLayoutSnapshot<TabEntry> | null>(null)
  const previousContainerTopRef = useRef<number | null>(null)
  const activeAnimationsRef = useRef(new Map<string, SidebarActiveMotion>())

  useLayoutEffect(() => {
    if (input.enabled === false) {
      previousLayoutRef.current = input.layout
      previousContainerTopRef.current = input.containerRef?.current?.getBoundingClientRect().top ?? null
      cancelSidebarMotionAnimations(activeAnimationsRef.current)
      return
    }

    const previous = previousLayoutRef.current
    const nextContainerTop = input.containerRef?.current?.getBoundingClientRect().top ?? null
    const previousContainerTop = previousContainerTopRef.current
    const measuredContainerOffsetY =
      previousContainerTop !== null && nextContainerTop !== null
        ? previousContainerTop - nextContainerTop
        : 0
    previousContainerTopRef.current = nextContainerTop
    const context =
      Math.abs(measuredContainerOffsetY) > 0.5
        ? {
            ...input.context,
            containerOffsetY:
              (input.context?.containerOffsetY ?? 0) + measuredContainerOffsetY,
          }
        : input.context
    const plan = planSidebarMotion(previous, input.layout, context)
    previousLayoutRef.current = input.layout

    const enterExitCount = plan.commands.filter((command) =>
      command.kind === 'enter' || command.kind === 'exit'
    ).length
    const shouldLogMotionPlan =
      plan.commands.length > 0 &&
      (
        enterExitCount > 0 ||
        context?.animateRowsDuringGroupDrag ||
        context?.draggingGroupId ||
        context?.holdRemovedGroupId ||
        context?.isDraggingGroupVisual
      )
    if (shouldLogMotionPlan) {
      logSidebarDragDebugAlways('sidebar:motion-plan', {
        commandCount: plan.commands.length,
        commands: plan.commands.slice(0, 80).map(summarizeSidebarMotionCommand),
        context: context ?? null,
        enterExitCount,
        nextRows: input.layout.rows.map((row) => ({
          kind: row.kind,
          motionKey: row.motionKey,
          renderKey: row.renderKey,
          top: row.layout.top,
        })),
        previousRows: previous?.rows.map((row) => ({
          kind: row.kind,
          motionKey: row.motionKey,
          renderKey: row.renderKey,
          top: row.layout.top,
        })) ?? null,
      })
    }

    applySidebarMotionCommands(
      plan.commands,
      input.rowElementsRef.current,
      activeAnimationsRef.current,
    )
    traceSidebarMotionFrame({
      appliedMotionKeys: plan.commands
        .filter((command) => command.kind !== 'hold' && input.rowElementsRef.current.has(command.rowKey))
        .map((command) => command.motionKey),
      appliedRowKeys: plan.commands
        .filter((command) => command.kind !== 'hold' && input.rowElementsRef.current.has(command.rowKey))
        .map((command) => command.rowKey),
      context,
      next: input.layout,
      plan,
      previous,
    })
  }, [input.containerRef, input.context, input.enabled, input.layout, input.rowElementsRef])

  useLayoutEffect(() => {
    const activeAnimations = activeAnimationsRef.current
    return () => {
      cancelSidebarMotionAnimations(activeAnimations)
    }
  }, [])
}

export function useSidebarMeasuredVerticalMotion(
  input: {
    elementRef: { current: HTMLElement | null }
    enabled?: boolean
    motionKey: string
    preserveRuntimeProjectionTransform?: boolean
  },
) {
  const previousTopRef = useRef<number | null>(null)
  const activeAnimationRef = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const element = input.elementRef.current
    if (input.enabled === false) {
      activeAnimationRef.current?.cancel()
      activeAnimationRef.current = null
      if (element) {
        cleanupSidebarMotionElement(element, {
          preserveRuntimeProjectionTransform: input.preserveRuntimeProjectionTransform,
        })
      }
      previousTopRef.current = element?.offsetTop ?? null
      return
    }

    const nextTop = element?.offsetTop ?? null
    const command = planSidebarMeasuredVerticalMotion({
      motionKey: input.motionKey,
      nextTop,
      previousTop: previousTopRef.current,
    })
    previousTopRef.current = nextTop
    if (!element || !command) return
    if (
      input.preserveRuntimeProjectionTransform === true &&
      element.dataset.sidebarRuntimeProjectionTransform === 'true'
    ) {
      return
    }

    activeAnimationRef.current?.cancel()
    cleanupSidebarMotionElement(element)
    element.style.setProperty('will-change', 'transform')
    recordSidebarDragPerformanceCounter('waapiAnimationsStarted')
    const animation = element.animate(
      [
        { transform: translate(command.from) },
        { transform: translate(command.to) },
      ],
      {
        duration: command.durationMs,
        easing: command.easing,
        fill: 'none',
      },
    )
    activeAnimationRef.current = animation
    void animation.finished
      .catch(() => {})
      .then(() => {
        if (activeAnimationRef.current !== animation) return
        activeAnimationRef.current = null
        cleanupSidebarMotionElement(element)
      })
  })

  useLayoutEffect(() => {
    return () => {
      activeAnimationRef.current?.cancel()
      activeAnimationRef.current = null
      const element = input.elementRef.current
      if (element) {
        cleanupSidebarMotionElement(element, {
          preserveRuntimeProjectionTransform: input.preserveRuntimeProjectionTransform,
        })
      }
    }
  }, [input.elementRef, input.preserveRuntimeProjectionTransform])
}
