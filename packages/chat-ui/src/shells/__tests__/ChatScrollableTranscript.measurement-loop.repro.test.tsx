// @vitest-environment jsdom
// Run from the repository root with:
// pnpm -C packages/chat-ui test:measurement-depth-regression

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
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

  beforeEach(() => {
    measurementReads = 0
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

    class ReentrantResizeObserver implements ResizeObserver {
      constructor(_callback: ResizeObserverCallback) {}
      observe(_element: Element) {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ReentrantResizeObserver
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
    expect(measurementReads).toBeLessThan(10)
  })
})
