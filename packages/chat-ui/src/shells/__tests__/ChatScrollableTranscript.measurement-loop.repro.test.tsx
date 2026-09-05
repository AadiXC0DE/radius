// @vitest-environment jsdom
// Run from the repository root with:
// pnpm -C packages/chat-ui test:measurement-depth-regression

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// React silently ignores updates after unmount. Count attempted dispatches so
// the cancellation test fails if a stale microtask calls a setter anyway.
const stateDispatches = vi.hoisted(() => ({ count: 0 }))

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T,>(initialValue: T | (() => T)) => {
      const [value, setValue] = actual.useState(initialValue)
      const dispatch = actual.useCallback((next: React.SetStateAction<T>) => {
        stateDispatches.count += 1
        setValue(next)
      }, [setValue])
      return [value, dispatch] as const
    },
    useMemo: <T,>(factory: () => T, dependencies: React.DependencyList | undefined) => {
      const forceUnstableMemo = (
        globalThis as typeof globalThis & { __RADIUS_REPRO_UNSTABLE_CHAT_MEMO__?: boolean }
      ).__RADIUS_REPRO_UNSTABLE_CHAT_MEMO__
      const value = actual.useMemo(factory, dependencies)
      if (
        forceUnstableMemo
        && Array.isArray(value)
        && value.some((entry) => (
          typeof entry === 'object'
          && entry !== null
          && 'userEntry' in entry
        ))
      ) {
        return [...value] as T
      }
      return value
    },
  }
})

import type { AgentEventItem, AgentRunEntry } from '@inspector/chat-core'

import { ChatScrollableTranscript } from '../ChatScrollableTranscript'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

function userEntry() {
  return {
    key: 'user-0',
    turnIndex: 0,
    messageIndex: 0,
    text: 'Use computer control to interact with the page.',
    sentAt: Date.UTC(2026, 8, 4, 20, 0),
  }
}

function computerUseRun(): AgentRunEntry {
  return {
    key: 'run-0',
    runId: 'run-0',
    turnIndex: 0,
    items: [
      {
        kind: 'interleaved-explore',
        key: 'run-0-work',
        runId: 'run-0',
        isActive: true,
        items: [
          {
            kind: 'tool',
            key: 'run-0-computer-use',
            runId: 'run-0',
            callId: 'run-0-computer-use-call',
            label: 'Inspecting the current browser tab',
            status: 'streaming',
            toolName: 'js:cua_repl',
          },
        ],
      },
    ],
  }
}

function renderAgentItem(item: AgentEventItem): React.ReactNode {
  if (item.kind !== 'interleaved-explore') return null
  return (
    <div data-repro-computer-use-row="true">
      <span>Browser</span>
      <span>{item.items[0]?.kind === 'tool' ? item.items[0].label : null}</span>
    </div>
  )
}

describe('ChatScrollableTranscript measurement-loop crash regression', () => {
  let container: HTMLDivElement
  let root: Root
  let originalResizeObserver: typeof ResizeObserver | undefined
  let originalOffsetHeight: PropertyDescriptor | undefined
  let rectSpy: ReturnType<typeof vi.spyOn> | undefined
  let measurementReads = 0
  let stableHeights: Map<string, number> | undefined
  let resizeObservers: Array<{
    targets: Set<Element>
    deliver: () => void
  }>

  function renderMeasuredTranscript(suspended = false, strict = false) {
    const transcript = (
      <ChatScrollableTranscript
        userMessageEntries={[0, 1].map((index) => ({
          ...userEntry(), key: `user-${index}`, turnIndex: index, messageIndex: index,
        }))}
        agentRunEntries={[0, 1].map((index) => ({
          key: `run-${index}`, runId: `run-${index}`, turnIndex: index,
          items: [{
            kind: 'assistant' as const, key: `text-${index}`, segmentId: `text-${index}`,
            runId: `run-${index}`, text: 'Completed response', isFinal: true,
          }],
        }))}
        renderUserMessage={(entry) => <p>{entry.text}</p>}
        renderAgentItem={(item) => item.kind === 'assistant' ? <p>{item.text}</p> : null}
        containOffscreenTurnGroups={false}
        suspendAgentContent={suspended ? { placeholderMinHeight: '1px' } : undefined}
        suppressEmptyState
      />
    )
    root.render(strict ? <React.StrictMode>{transcript}</React.StrictMode> : transcript)
  }

  function deliverTurnResize(index: number) {
    const element = container.querySelector(`[data-message-key="user-user-${index}"]`)
    expect(element).not.toBeNull()
    const observer = resizeObservers.find(({ targets }) => element && targets.has(element))
    expect(observer).toBeDefined()
    observer?.deliver()
  }

  function expectReservedHeights(heights: number[]) {
    for (const [index, height] of heights.entries()) {
      const element = container.querySelector<HTMLElement>(`[data-message-key="user-user-${index}"]`)
      expect(element?.style.minHeight).toBe(`${height}px`)
    }
  }

  beforeEach(() => {
    measurementReads = 0
    stableHeights = undefined
    resizeObservers = []
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    originalResizeObserver = globalThis.ResizeObserver
    originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    ;(
      globalThis as typeof globalThis & { __RADIUS_REPRO_UNSTABLE_CHAT_MEMO__?: boolean }
    ).__RADIUS_REPRO_UNSTABLE_CHAT_MEMO__ = true

    let measurement = 200
    const nextHeight = (element: HTMLElement) => {
      if (element.dataset.chatTurnGroup !== 'true') return 0
      measurementReads += 1
      if (stableHeights) return stableHeights.get(element.dataset.messageKey ?? '') ?? 200
      measurement = measurement === 200 ? 201 : 200
      return measurement
    }

    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        return nextHeight(this as HTMLElement)
      },
    })
    rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const element = this as HTMLElement
      const height = element.dataset.chatTurnGroup === 'true' ? 0 : nextHeight(element)
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 800,
        bottom: height,
        width: 800,
        height,
        toJSON: () => ({}),
      } as DOMRect
    })

    class ControlledResizeObserver implements ResizeObserver {
      readonly targets = new Set<Element>()
      constructor(private readonly callback: ResizeObserverCallback) {
        resizeObservers.push(this)
      }
      observe(element: Element) { this.targets.add(element) }
      unobserve(element: Element) { this.targets.delete(element) }
      disconnect() { this.targets.clear() }
      deliver() { this.callback([], this) }
    }
    globalThis.ResizeObserver = ControlledResizeObserver
  })

  afterEach(() => {
    try {
      act(() => root.unmount())
    } catch {
      // Keep cleanup reliable if this regression ever starts crashing again.
    }
    container.remove()
    if (originalOffsetHeight) {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
    }
    rectSpy?.mockRestore()
    globalThis.ResizeObserver = originalResizeObserver as typeof ResizeObserver
    delete (
      globalThis as typeof globalThis & { __RADIUS_REPRO_UNSTABLE_CHAT_MEMO__?: boolean }
    ).__RADIUS_REPRO_UNSTABLE_CHAT_MEMO__
    vi.restoreAllMocks()
  })

  it('does not recurse when a computer-use row alternates by one pixel during identity churn', async () => {
    let crash: unknown
    try {
      await act(async () => {
        root.render(
          <ChatScrollableTranscript
            userMessageEntries={[userEntry()]}
            agentRunEntries={[computerUseRun()]}
            renderUserMessage={(entry) => <p>{entry.text}</p>}
            renderAgentItem={renderAgentItem}
            isStreaming
            visualStyle="inline-start"
            suppressEmptyState
          />,
        )
        await Promise.resolve()
        await Promise.resolve()
      })
    } catch (error) {
      crash = error
    }

    expect(crash).toBeUndefined()
    expect(measurementReads).toBeGreaterThan(0)
    expect(measurementReads).toBeLessThan(10)
  })

  it.each([201, 199])('retains a stable one-pixel change to %ipx reported by ResizeObserver', async (height) => {
    stableHeights = new Map()
    await act(async () => renderMeasuredTranscript())

    await act(async () => {
      stableHeights?.set('user-user-0', height)
      stableHeights?.set('user-user-1', height)
      deliverTurnResize(0)
      deliverTurnResize(1)
    })
    await act(async () => renderMeasuredTranscript(true))

    expectReservedHeights([height, height])
  })

  it('coalesces observer deliveries and publishes the latest height for every row', async () => {
    stableHeights = new Map()
    await act(async () => renderMeasuredTranscript())
    const pending: VoidFunction[] = []
    const queue = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => pending.push(callback))

    stableHeights.set('user-user-0', 210)
    deliverTurnResize(0)
    stableHeights.set('user-user-0', 230)
    deliverTurnResize(0)
    stableHeights.set('user-user-1', 310)
    deliverTurnResize(1)
    queue.mockRestore()

    expect(pending).toHaveLength(1)
    const before = stateDispatches.count
    await act(async () => { pending.forEach((callback) => callback()) })
    expect(stateDispatches.count - before).toBe(1)
    await act(async () => renderMeasuredTranscript(true))
    expectReservedHeights([230, 310])
  })

  it('settles observer jitter in one update and stops scheduling when the height is unchanged', async () => {
    stableHeights = new Map()
    await act(async () => renderMeasuredTranscript())
    const pending: VoidFunction[] = []
    const queue = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => pending.push(callback))
    for (let index = 0; index < 51; index += 1) {
      stableHeights.set('user-user-0', index % 2 === 0 ? 201 : 200)
      deliverTurnResize(0)
    }
    queue.mockRestore()
    expect(pending).toHaveLength(1)

    const before = stateDispatches.count
    await act(async () => { pending.forEach((callback) => callback()) })
    expect(stateDispatches.count - before).toBe(1)
    const unchangedQueue = vi.spyOn(globalThis, 'queueMicrotask')
    deliverTurnResize(0)
    deliverTurnResize(0)
    expect(unchangedQueue).not.toHaveBeenCalled()
    unchangedQueue.mockRestore()

    await act(async () => renderMeasuredTranscript(true))
    expectReservedHeights([201, 200])
  })

  it('ignores observer invalidations queued before unmount and measures a new mount normally', async () => {
    stableHeights = new Map()
    await act(async () => renderMeasuredTranscript())
    const pending: VoidFunction[] = []
    const queue = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => pending.push(callback))
    stableHeights.set('user-user-0', 230)
    deliverTurnResize(0)
    queue.mockRestore()
    expect(pending).toHaveLength(1)

    act(() => root.render(null))
    expect(resizeObservers.every(({ targets }) => targets.size === 0)).toBe(true)
    const before = stateDispatches.count
    await act(async () => { pending.forEach((callback) => callback()) })
    expect(stateDispatches.count).toBe(before)

    await act(async () => renderMeasuredTranscript())
    await act(async () => renderMeasuredTranscript(true))
    expectReservedHeights([230, 200])
  })

  it('keeps measuring after StrictMode replays effect cleanup', async () => {
    stableHeights = new Map()
    await act(async () => renderMeasuredTranscript(false, true))
    await act(async () => {
      stableHeights?.set('user-user-0', 231)
      deliverTurnResize(0)
    })
    await act(async () => renderMeasuredTranscript(true, true))
    expectReservedHeights([231, 200])
  })
})
