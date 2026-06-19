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

function renderAgentItem(item: AgentEventItem): React.ReactNode {
  if (item.kind === 'assistant') return <p>{item.text}</p>
  return null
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
