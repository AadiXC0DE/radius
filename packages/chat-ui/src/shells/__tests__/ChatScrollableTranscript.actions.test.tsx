// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentEventItem, AgentRunEntry } from '@inspector/chat-core'

import { ChatScrollableTranscript } from '../ChatScrollableTranscript'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

function userEntry(key: string, turnIndex: number, sentAt: number) {
  return {
    key,
    turnIndex,
    messageIndex: turnIndex,
    text: `Prompt ${turnIndex}`,
    sentAt,
  }
}

function assistantRun(key: string, turnIndex: number): AgentRunEntry {
  return {
    key,
    turnIndex,
    runId: key,
    items: [
      {
        kind: 'assistant',
        key: `${key}-assistant`,
        runId: key,
        segmentId: `${key}-segment`,
        text: `Reply ${turnIndex}`,
        isFinal: true,
      },
    ],
  }
}

function steeringBoundaryRun(key: string, turnIndex: number): AgentRunEntry {
  return {
    key,
    turnIndex,
    runId: key,
    items: [
      {
        kind: 'system',
        key: `${key}-backoff`,
        runId: key,
        level: 'info',
        message: 'Waiting for model capacity.',
        display: 'status',
        presentation: 'provider-backoff',
      },
      {
        kind: 'system',
        key: `${key}-steering`,
        runId: key,
        level: 'info',
        message: 'Steered conversation',
        display: 'status',
        presentation: 'steering',
      },
      {
        kind: 'interleaved-explore',
        key: `${key}-post-steer-work`,
        runId: key,
        isActive: false,
        startedAtMs: Date.UTC(2026, 5, 11, 18, 21),
        completedAtMs: Date.UTC(2026, 5, 11, 18, 21, 1),
        items: [
          {
            kind: 'tool',
            key: `${key}-post-steer-tool`,
            runId: key,
            callId: `${key}-post-steer-tool-call`,
            label: 'Reading after steer',
            status: 'completed',
            toolName: 'read',
          },
        ],
      },
      {
        kind: 'assistant',
        key: `${key}-assistant`,
        runId: key,
        segmentId: `${key}-segment`,
        text: 'Reply after steer',
        isFinal: true,
      },
    ],
  }
}

function compactionRun(key: string, turnIndex: number): AgentRunEntry {
  return {
    key,
    turnIndex,
    runId: key,
    items: [
      {
        kind: 'system',
        key: `${key}-compaction`,
        runId: key,
        level: 'info',
        message: '[compacted]',
        display: 'status',
      },
    ],
  }
}

function assistantRunWithPiEditDetails(key: string, turnIndex: number): AgentRunEntry {
  return {
    key,
    turnIndex,
    runId: key,
    items: [
      {
        kind: 'interleaved-explore',
        key: `${key}-work`,
        runId: key,
        isActive: false,
        items: [
          {
            kind: 'tool',
            key: `${key}-edit`,
            runId: key,
            callId: `${key}-edit-call`,
            label: 'Edited agent-send-button.tsx',
            status: 'completed',
            toolName: 'edit',
            tool: { kind: 'edit', protocol: 'native', isExploreLike: true },
            payload: {
              args: {
                path: 'src/renderer/features/agents/components/agent-send-button.tsx',
              },
              result: {
                success: {
                  content: [{
                    type: 'text',
                    text: 'Successfully replaced 3 block(s) in src/renderer/features/agents/components/agent-send-button.tsx.',
                  }],
                  details: {
                    diff: [
                      '-20   const oldClass = "bg-violet-500"',
                      '+20   const newClass = "bg-blue-500"',
                    ].join('\n'),
                    patch: [
                      'diff --git a/src/renderer/features/agents/components/agent-send-button.tsx b/src/renderer/features/agents/components/agent-send-button.tsx',
                      '--- a/src/renderer/features/agents/components/agent-send-button.tsx',
                      '+++ b/src/renderer/features/agents/components/agent-send-button.tsx',
                      '@@ -20,1 +20,1 @@',
                      '-  const oldClass = "bg-violet-500"',
                      '+  const newClass = "bg-blue-500"',
                    ].join('\n'),
                    firstChangedLine: 20,
                    linesAdded: 8,
                    linesRemoved: 3,
                  },
                },
              },
            },
          },
        ],
      },
      {
        kind: 'assistant',
        key: `${key}-assistant`,
        runId: key,
        segmentId: `${key}-segment`,
        text: `Reply ${turnIndex}`,
        isFinal: true,
      },
    ],
  }
}

function assistantRunWithPiEditFileList(key: string, turnIndex: number, fileCount: number): AgentRunEntry {
  return {
    key,
    turnIndex,
    runId: key,
    items: [
      {
        kind: 'interleaved-explore',
        key: `${key}-work`,
        runId: key,
        isActive: false,
        items: [
          {
            kind: 'tool',
            key: `${key}-edit`,
            runId: key,
            callId: `${key}-edit-call`,
            label: `Edited ${fileCount} files`,
            status: 'completed',
            toolName: 'edit',
            tool: { kind: 'edit', protocol: 'native', isExploreLike: true },
            payload: {
              args: {},
              result: {
                success: {
                  files: Array.from({ length: fileCount }, (_, index) => ({
                    path: `src/file-${index + 1}.ts`,
                    additions: index + 1,
                    deletions: index,
                    diffString: [
                      `diff --git a/src/file-${index + 1}.ts b/src/file-${index + 1}.ts`,
                      `--- a/src/file-${index + 1}.ts`,
                      `+++ b/src/file-${index + 1}.ts`,
                      '@@ -1,1 +1,1 @@',
                      '-old',
                      '+new',
                    ].join('\n'),
                  })),
                },
              },
            },
          },
        ],
      },
      {
        kind: 'assistant',
        key: `${key}-assistant`,
        runId: key,
        segmentId: `${key}-segment`,
        text: `Reply ${turnIndex}`,
        isFinal: true,
      },
    ],
  }
}

function timedInterleavedWorkRun(
  key: string,
  turnIndex: number,
  startedAtMs: number,
  completedAtMs?: number,
): AgentRunEntry {
  const isActive = completedAtMs === undefined
  return {
    key,
    turnIndex,
    runId: key,
    items: [
      {
        kind: 'interleaved-explore',
        key: `${key}-work`,
        runId: key,
        isActive,
        startedAtMs,
        completedAtMs,
        items: [
          {
            kind: 'tool',
            key: `${key}-tool`,
            runId: key,
            callId: `${key}-tool-call`,
            label: 'Reading files',
            status: isActive ? 'streaming' : 'completed',
            toolName: 'read',
          },
        ],
      },
    ],
  }
}

function renderAgentItem(item: AgentEventItem): React.ReactNode {
  if (item.kind === 'assistant') return <p>{item.text}</p>
  return null
}

function disableIdleSchedulingForTimers(): () => void {
  const scheduler = window as typeof window & {
    requestIdleCallback?: unknown
    cancelIdleCallback?: unknown
  }
  const originalRequestIdleCallback = scheduler.requestIdleCallback
  const originalCancelIdleCallback = scheduler.cancelIdleCallback
  scheduler.requestIdleCallback = undefined
  scheduler.cancelIdleCallback = undefined
  return () => {
    scheduler.requestIdleCallback = originalRequestIdleCallback
    scheduler.cancelIdleCallback = originalCancelIdleCallback
  }
}

describe('ChatScrollableTranscript assistant actions', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      void callback
      return 0
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps the latest copy button visible while older assistant actions reveal on hover', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
            userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
            assistantRun('run-2', 1),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-chat-agent-run-actions="true"]'),
    )
    expect(rows).toHaveLength(2)

    expect(rows[0].dataset.chatAgentRunActionsCurrent).toBeUndefined()
    expect(rows[0].className).toContain('opacity-0')
    expect(rows[0].className).toContain('group-hover:opacity-100')

    expect(rows[1].dataset.chatAgentRunActionsCurrent).toBe('true')
    expect(rows[1].className).toContain('opacity-100')

    const latestTime = rows[1].querySelector<HTMLElement>('[data-chat-agent-run-time="true"]')
    expect(latestTime?.textContent).toMatch(/\d/)
    expect(latestTime?.className).toContain('max-w-0')
    expect(latestTime?.className).toContain('group-hover:max-w-[5rem]')
  })

  it('hides the latest copy button while the agent run is streaming', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          isStreaming
          suppressEmptyState
        />,
      )
    })

    const row = container.querySelector<HTMLElement>('[data-chat-agent-run-actions="true"]')
    expect(row).not.toBeNull()
    expect(row?.dataset.chatAgentRunActionsCurrent).toBe('true')
    expect(row?.className).toContain('opacity-0')
    expect(row?.className).toContain('pointer-events-none')
  })

  it('keeps steered turns in order when multiple agent runs share a turn', async () => {
    const renderStatusAwareAgentItem = (item: AgentEventItem): React.ReactNode => {
      if (item.kind === 'assistant') return <p>{item.text}</p>
      if (item.kind === 'system') return <span>{item.message}</span>
      return null
    }

    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
            {
              ...userEntry('steer-1', 0, Date.UTC(2026, 5, 11, 18, 21)),
              messageIndex: 1,
              text: 'Please steer this turn',
              delivery: 'steer',
            },
          ]}
          agentRunEntries={[
            assistantRun('run-before-steer', 0),
            steeringBoundaryRun('run-1', 0),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderStatusAwareAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const transcriptText = container.textContent ?? ''
    const initialReplyIndex = transcriptText.indexOf('Reply 0')
    const providerStatusIndex = transcriptText.indexOf('Waiting for model capacity.')
    const steerMarkerIndex = transcriptText.indexOf('Steered conversation')
    const postSteerWorkedIndex = transcriptText.indexOf('Worked', steerMarkerIndex)
    const steerBubbleIndex = transcriptText.indexOf('Please steer this turn')
    const postSteerReplyIndex = transcriptText.indexOf('Reply after steer')

    expect(initialReplyIndex).toBeGreaterThanOrEqual(0)
    expect(providerStatusIndex).toBeGreaterThanOrEqual(0)
    expect(providerStatusIndex).toBeGreaterThan(initialReplyIndex)
    expect(steerMarkerIndex).toBeGreaterThan(providerStatusIndex)
    expect(postSteerWorkedIndex).toBeGreaterThan(steerMarkerIndex)
    expect(steerBubbleIndex).toBeGreaterThan(postSteerWorkedIndex)
    expect(postSteerReplyIndex).toBeGreaterThan(steerBubbleIndex)
  })

  it('renders model change dividers before the message that switched models', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
            userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
            assistantRun('run-2', 1),
          ]}
          modelChangeEvents={[
            {
              key: 'model-change-user-2',
              beforeUserMessageKey: 'user-2',
              fromModelLabel: 'GPT-5.5',
              toModelLabel: 'GPT-5.4',
            },
          ]}
          renderUserMessage={(entry) => <div data-user-entry={entry.key}>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const divider = container.querySelector<HTMLElement>('[data-chat-model-change-event="true"]')
    expect(divider).not.toBeNull()
    expect(divider?.textContent).toContain('Model changed from GPT-5.5 to GPT-5.4.')
    expect(divider?.querySelectorAll('svg')).toHaveLength(1)

    const orderedNodes = Array.from(container.querySelectorAll<HTMLElement>(
      '[data-chat-model-change-event="true"], [data-user-entry="user-2"]',
    ))
    expect(orderedNodes[0].dataset.chatModelChangeEvent).toBe('true')
    expect(orderedNodes[1].dataset.userEntry).toBe('user-2')
  })

  it('can render only a recent turn window for background chat surfaces', async () => {
    const renderUserMessageSpy = vi.fn((entry) => <div>{entry.text}</div>)
    const renderAgentItemSpy = vi.fn(renderAgentItem)

    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
            userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 21)),
            userEntry('user-3', 2, Date.UTC(2026, 5, 11, 18, 22)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
            assistantRun('run-2', 1),
            assistantRun('run-3', 2),
          ]}
          renderUserMessage={renderUserMessageSpy}
          renderAgentItem={renderAgentItemSpy}
          visualStyle="inline-start"
          renderWindow={{ maxTurnGroups: 1 }}
          suppressEmptyState
        />,
      )
    })

    expect(container.textContent).toContain('2 older turns not mounted')
    expect(container.textContent).toContain('Prompt 2')
    expect(container.textContent).toContain('Reply 2')
    expect(container.textContent).not.toContain('Prompt 0')
    expect(container.textContent).not.toContain('Reply 0')
    expect(container.textContent).not.toContain('Prompt 1')
    expect(container.textContent).not.toContain('Reply 1')
    expect(renderUserMessageSpy).toHaveBeenCalledTimes(1)
    expect(renderUserMessageSpy.mock.calls[0][0].key).toBe('user-3')
    expect(renderAgentItemSpy).toHaveBeenCalledTimes(1)
    expect(renderAgentItemSpy.mock.calls[0][0].key).toBe('run-3-assistant')
  })

  it('can suspend agent bodies while keeping recent background turn structure mounted', async () => {
    const renderAgentItemSpy = vi.fn(renderAgentItem)

    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
            userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 21)),
            userEntry('user-3', 2, Date.UTC(2026, 5, 11, 18, 22)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
            assistantRun('run-2', 1),
            assistantRun('run-3', 2),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItemSpy}
          visualStyle="inline-start"
          renderWindow={{ maxTurnGroups: 2 }}
          suspendAgentContent={{ placeholderMinHeight: '9rem' }}
          suppressEmptyState
        />,
      )
    })

    expect(container.textContent).toContain('1 older turns not mounted')
    expect(container.textContent).toContain('Prompt 1')
    expect(container.textContent).toContain('Prompt 2')
    expect(container.textContent).not.toContain('Reply 1')
    expect(container.textContent).not.toContain('Reply 2')
    expect(renderAgentItemSpy).not.toHaveBeenCalled()
    const placeholders = container.querySelectorAll<HTMLElement>('[data-chat-suspended-agent-content="true"]')
    expect(placeholders).toHaveLength(2)
    expect(placeholders[0]?.style.minHeight).toBe('9rem')
  })

  it('contains historical non-sticky turn groups for offscreen layout and paint skipping', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
            userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 21)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
            assistantRun('run-2', 1),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const firstTurn = container.querySelector<HTMLElement>('[data-message-key="user-user-1"]')
    const lastTurn = container.querySelector<HTMLElement>('[data-message-key="user-user-2"]')

    expect(firstTurn?.dataset.chatTurnOffscreenContained).toBe('true')
    expect(firstTurn?.style.contentVisibility).toBe('auto')
    expect(firstTurn?.style.containIntrinsicSize).toContain('28rem')
    expect(lastTurn?.dataset.chatTurnOffscreenContained).toBeUndefined()
    expect(lastTurn?.style.contentVisibility).toBe('')
  })

  it('keeps the measured height when the previous last turn becomes historical', async () => {
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        const element = this as HTMLElement
        return element.dataset.messageKey === 'user-user-2' ? 913 : 240
      },
    })
    try {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        const element = this as HTMLElement
        const height = element.dataset.messageKey === 'user-user-2' ? 913 : 240
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 100,
          bottom: height,
          width: 100,
          height,
          toJSON: () => ({}),
        } as DOMRect
      })

      const renderTranscript = (turnCount: number) => {
        root.render(
          <ChatScrollableTranscript
            userMessageEntries={Array.from({ length: turnCount }, (_, index) =>
              userEntry(`user-${index + 1}`, index, Date.UTC(2026, 5, 11, 18, 20 + index)),
            )}
            agentRunEntries={Array.from({ length: turnCount }, (_, index) =>
              assistantRun(`run-${index + 1}`, index),
            )}
            renderUserMessage={(entry) => <div>{entry.text}</div>}
            renderAgentItem={renderAgentItem}
            visualStyle="inline-start"
            suppressEmptyState
          />,
        )
      }

      await act(async () => {
        renderTranscript(2)
      })
      await act(async () => {})

      const secondTurnBeforeAppend = container.querySelector<HTMLElement>('[data-message-key="user-user-2"]')
      expect(secondTurnBeforeAppend?.style.contentVisibility).toBe('')
      expect(secondTurnBeforeAppend?.offsetHeight).toBe(913)

      await act(async () => {
        renderTranscript(3)
      })

      const secondTurnAfterAppend = container.querySelector<HTMLElement>('[data-message-key="user-user-2"]')
      expect(secondTurnAfterAppend?.dataset.chatTurnOffscreenContained).toBe('true')
      expect(secondTurnAfterAppend?.style.contentVisibility).toBe('auto')
      expect(secondTurnAfterAppend?.style.containIntrinsicSize).toContain('913px')
    } finally {
      if (originalOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
      }
    }
  })

  it('provides turn copy history lazily to user messages', async () => {
    const copyGetters: Array<(() => string | undefined) | undefined> = []
    const renderUserMessageSpy = vi.fn((entry, args) => {
      copyGetters.push(args.getCopyText)
      return <div>{entry.text}</div>
    })

    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
          ]}
          agentRunEntries={[
            assistantRun('run-1', 0),
          ]}
          renderUserMessage={renderUserMessageSpy}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    expect(renderUserMessageSpy).toHaveBeenCalledTimes(1)
    expect(renderUserMessageSpy.mock.calls[0][1].copyText).toBeUndefined()
    expect(copyGetters[0]).toBeTypeOf('function')
    expect(copyGetters[0]?.()).toContain('Reply 0')
  })

  it('progressively mounts older historical agent content after the recent tail', async () => {
    vi.useFakeTimers()
    const restoreIdleScheduling = disableIdleSchedulingForTimers()

    try {
      const renderAgentItemSpy = vi.fn((item: AgentEventItem) => {
        if (item.kind === 'assistant') return <p>{item.text}</p>
        return null
      })

      await act(async () => {
        root.render(
          <ChatScrollableTranscript
            userMessageEntries={[
              userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
              userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 21)),
              userEntry('user-3', 2, Date.UTC(2026, 5, 11, 18, 22)),
            ]}
            agentRunEntries={[
              assistantRun('run-1', 0),
              assistantRun('run-2', 1),
              assistantRun('run-3', 2),
            ]}
            renderUserMessage={(entry) => <div>{entry.text}</div>}
            renderAgentItem={renderAgentItemSpy}
            visualStyle="inline-start"
            suppressEmptyState
            deferHistoricalAgentContent={{
              initialTailTurnGroups: 1,
              batchSize: 1,
              batchDelayMs: 5,
              placeholderMinHeight: '10rem',
            }}
          />,
        )
      })

      expect(renderAgentItemSpy).toHaveBeenCalledTimes(1)
      expect(container.textContent).toContain('Prompt 0')
      expect(container.textContent).toContain('Reply 2')
      expect(container.textContent).not.toContain('Reply 0')
      expect(container.textContent).not.toContain('Reply 1')
      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(2)
      expect(
        container.querySelector<HTMLElement>('[data-chat-deferred-agent-content="true"]')?.style.minHeight,
      ).toBe('10rem')

      await act(async () => {
        vi.advanceTimersByTime(5)
      })

      expect(renderAgentItemSpy).toHaveBeenCalledTimes(2)
      expect(container.textContent).toContain('Reply 1')
      expect(container.textContent).not.toContain('Reply 0')
      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(1)

      await act(async () => {
        vi.advanceTimersByTime(5)
      })

      expect(renderAgentItemSpy).toHaveBeenCalledTimes(3)
      expect(container.textContent).toContain('Reply 0')
      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(0)
    } finally {
      restoreIdleScheduling()
      vi.useRealTimers()
    }
  })

  it('keeps mounted historical agent content mounted when a new turn is appended', async () => {
    vi.useFakeTimers()
    const restoreIdleScheduling = disableIdleSchedulingForTimers()

    try {
      const renderTranscript = (turnCount: number) => {
        root.render(
          <ChatScrollableTranscript
            userMessageEntries={Array.from({ length: turnCount }, (_, index) =>
              userEntry(`user-${index + 1}`, index, Date.UTC(2026, 5, 11, 18, 20 + index)),
            )}
            agentRunEntries={Array.from({ length: turnCount }, (_, index) =>
              assistantRun(`run-${index + 1}`, index),
            )}
            renderUserMessage={(entry) => <div>{entry.text}</div>}
            renderAgentItem={renderAgentItem}
            visualStyle="inline-start"
            suppressEmptyState
            deferHistoricalAgentContent={{
              initialTailTurnGroups: 1,
              batchSize: 1,
              batchDelayMs: 5,
              placeholderMinHeight: '10rem',
            }}
          />,
        )
      }

      await act(async () => {
        renderTranscript(3)
      })

      await act(async () => {
        vi.advanceTimersByTime(5)
      })
      await act(async () => {
        vi.advanceTimersByTime(5)
      })

      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(0)
      expect(container.textContent).toContain('Reply 0')
      expect(container.textContent).toContain('Reply 1')

      await act(async () => {
        renderTranscript(4)
      })

      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(0)
      expect(container.textContent).toContain('Reply 0')
      expect(container.textContent).toContain('Reply 1')
      expect(container.textContent).toContain('Reply 2')
      expect(container.textContent).toContain('Reply 3')
    } finally {
      restoreIdleScheduling()
      vi.useRealTimers()
    }
  })

  it('keeps mounted historical agent content mounted after a background render window', async () => {
    vi.useFakeTimers()
    const restoreIdleScheduling = disableIdleSchedulingForTimers()

    try {
      const userMessageEntries = [
        userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
        userEntry('user-2', 1, Date.UTC(2026, 5, 11, 18, 21)),
        userEntry('user-3', 2, Date.UTC(2026, 5, 11, 18, 22)),
      ]
      const agentRunEntries = [
        assistantRun('run-1', 0),
        assistantRun('run-2', 1),
        assistantRun('run-3', 2),
      ]
      const renderTranscript = (visible: boolean) => {
        root.render(
          <ChatScrollableTranscript
            userMessageEntries={userMessageEntries}
            agentRunEntries={agentRunEntries}
            renderUserMessage={(entry) => <div>{entry.text}</div>}
            renderAgentItem={renderAgentItem}
            visualStyle="inline-start"
            suppressEmptyState
            renderWindow={visible ? undefined : { maxTurnGroups: 1 }}
            deferHistoricalAgentContent={visible
              ? {
                  initialTailTurnGroups: 1,
                  batchSize: 1,
                  batchDelayMs: 5,
                  placeholderMinHeight: '10rem',
                }
              : undefined}
            suspendAgentContent={visible ? undefined : { placeholderMinHeight: '9rem' }}
          />,
        )
      }

      await act(async () => {
        renderTranscript(true)
      })

      await act(async () => {
        vi.advanceTimersByTime(5)
      })
      await act(async () => {
        vi.advanceTimersByTime(5)
      })

      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(0)

      await act(async () => {
        renderTranscript(false)
      })

      expect(container.textContent).toContain('2 older turns not mounted')

      await act(async () => {
        renderTranscript(true)
      })

      expect(container.querySelectorAll('[data-chat-deferred-agent-content="true"]')).toHaveLength(0)
      expect(container.textContent).toContain('Reply 0')
      expect(container.textContent).toContain('Reply 1')
      expect(container.textContent).toContain('Reply 2')
    } finally {
      restoreIdleScheduling()
      vi.useRealTimers()
    }
  })

  it('defers rendering completed work item bodies until their disclosure opens', async () => {
    const renderedKinds: string[] = []
    const renderAgentItemSpy = vi.fn((item: AgentEventItem) => {
      renderedKinds.push(item.kind)
      if (item.kind === 'assistant') return <p>{item.text}</p>
      return <div data-work-item-rendered="true">Deferred work rendered</div>
    })

    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            assistantRunWithPiEditDetails('run-1', 0),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItemSpy}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    expect(renderedKinds).toEqual(['assistant'])
    expect(container.textContent).toContain('Worked')
    expect(container.textContent).not.toContain('Deferred work rendered')

    const disclosureButton = container.querySelector<HTMLButtonElement>(
      '[data-streaming-style-part="worked-disclosure-button"]',
    )
    expect(disclosureButton).not.toBeNull()

    await act(async () => {
      disclosureButton?.click()
    })

    expect(renderedKinds).toContain('interleaved-explore')
    expect(container.textContent).toContain('Deferred work rendered')
  })

  it('keeps the active work duration from stepping backward when the turn completes', async () => {
    vi.useFakeTimers()
    const startedAtMs = Date.UTC(2026, 5, 22, 21, 20)
    const completedAtMs = startedAtMs + 3200
    vi.setSystemTime(completedAtMs)
    const renderWorkItem = (item: AgentEventItem): React.ReactNode => (
      item.kind === 'assistant' ? <p>{item.text}</p> : <div data-work-item="true">{item.kind}</div>
    )

    const renderTranscript = (isStreaming: boolean) => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 22, 21, 19)),
          ]}
          agentRunEntries={[
            timedInterleavedWorkRun('run-1', 0, startedAtMs, isStreaming ? undefined : completedAtMs),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderWorkItem}
          visualStyle="inline-start"
          isStreaming={isStreaming}
          suppressEmptyState
        />,
      )
    }

    await act(async () => {
      renderTranscript(true)
    })

    expect(container.textContent).toContain('Working for 3s')
    expect(container.textContent).not.toContain('Working for 4s')

    await act(async () => {
      renderTranscript(false)
    })

    expect(container.textContent).toContain('Worked for 3s')
  })

  it('renders compaction dividers with the model change divider chrome', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 20)),
          ]}
          agentRunEntries={[
            compactionRun('run-1', 0),
          ]}
          renderUserMessage={(entry) => <div data-user-entry={entry.key}>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const divider = container.querySelector<HTMLElement>('[data-streaming-style-part="context-compaction-divider"]')
    expect(divider).not.toBeNull()
    expect(divider?.textContent).toContain('Context automatically compacted.')
    expect(divider?.className).toContain('gap-3')
    expect(divider?.className).toContain('text-[13px]')
    expect(divider?.querySelectorAll('svg')).toHaveLength(1)

    const shell = divider?.parentElement
    expect(shell?.className).toContain('py-4')
  })

  it('uses Pi edit details for file summary diff totals', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            assistantRunWithPiEditDetails('run-1', 0),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const summary = container.querySelector<HTMLElement>('[data-streaming-style-part="files-changed-summary"]')
    expect(summary).not.toBeNull()
    expect(summary?.textContent).toContain('Edited 1 file')
    expect(summary?.textContent).toContain('+8')
    expect(summary?.textContent).toContain('-3')
    expect(summary?.textContent).not.toContain('+0')
    expect(summary?.textContent).not.toContain('-0')
  })

  it('limits changed file summary rows to three until expanded', async () => {
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            assistantRunWithPiEditFileList('run-1', 0, 5),
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
        />,
      )
    })

    const initialRows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-streaming-style-part="files-changed-row"]'),
    )
    expect(initialRows).toHaveLength(3)
    expect(container.textContent).toContain('src/file-1.ts')
    expect(container.textContent).toContain('src/file-3.ts')
    expect(container.textContent).not.toContain('src/file-4.ts')

    const toggle = container.querySelector<HTMLButtonElement>('[data-streaming-style-part="files-changed-more-toggle"]')
    expect(toggle).not.toBeNull()
    expect(toggle?.textContent).toContain('Show 2 more files')

    await act(async () => {
      toggle?.click()
    })

    const expandedRows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-streaming-style-part="files-changed-row"]'),
    )
    expect(expandedRows).toHaveLength(5)
    expect(container.textContent).toContain('src/file-5.ts')
    expect(container.querySelector('[data-streaming-style-part="files-changed-overflow"]')).not.toBeNull()
    expect(container.querySelector('[data-streaming-style-part="files-changed-more-toggle"]')?.textContent)
      .toContain('Collapse files')

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-streaming-style-part="files-changed-more-toggle"]')?.click()
    })

    const collapsedRows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-streaming-style-part="files-changed-row"]'),
    )
    expect(collapsedRows).toHaveLength(3)
    expect(container.textContent).not.toContain('src/file-5.ts')
  })

  it('passes Pi edit summary files to review actions', async () => {
    const onReviewFileChanges = vi.fn()
    await act(async () => {
      root.render(
        <ChatScrollableTranscript
          userMessageEntries={[
            userEntry('user-1', 0, Date.UTC(2026, 5, 11, 18, 25)),
          ]}
          agentRunEntries={[
            {
              ...assistantRunWithPiEditDetails('run-1', 0),
              turnId: 'turn-1',
            },
          ]}
          renderUserMessage={(entry) => <div>{entry.text}</div>}
          renderAgentItem={renderAgentItem}
          visualStyle="inline-start"
          suppressEmptyState
          onReviewFileChanges={onReviewFileChanges}
        />,
      )
    })

    const reviewButton = container.querySelector<HTMLButtonElement>('[data-streaming-style-part="files-changed-review"]')
    expect(reviewButton).not.toBeNull()
    await act(async () => {
      reviewButton?.click()
    })

    expect(onReviewFileChanges).toHaveBeenCalledTimes(1)
    expect(onReviewFileChanges.mock.calls[0][0]).toMatchObject({
      turnId: 'turn-1',
      files: [{
        path: 'src/renderer/features/agents/components/agent-send-button.tsx',
        additions: 8,
        deletions: 3,
        diffContent: [
          'diff --git a/src/renderer/features/agents/components/agent-send-button.tsx b/src/renderer/features/agents/components/agent-send-button.tsx',
          '--- a/src/renderer/features/agents/components/agent-send-button.tsx',
          '+++ b/src/renderer/features/agents/components/agent-send-button.tsx',
          '@@ -20,1 +20,1 @@',
          '-  const oldClass = "bg-violet-500"',
          '+  const newClass = "bg-blue-500"',
        ].join('\n'),
        displayDiffContent: [
          '-20   const oldClass = "bg-violet-500"',
          '+20   const newClass = "bg-blue-500"',
        ].join('\n'),
        firstChangedLine: 20,
      }],
    })
  })
})
