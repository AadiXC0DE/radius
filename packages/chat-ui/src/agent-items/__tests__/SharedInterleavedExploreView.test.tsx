// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { InterleavedExploreItem, ToolItem } from '@inspector/chat-core'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))

import { SharedInterleavedExploreView } from '../SharedInterleavedExploreView'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

function commandTool(overrides: Partial<ToolItem> = {}): ToolItem {
  return {
    kind: 'tool',
    key: 'tool-1',
    runId: 'run-1',
    callId: 'call-1',
    label: 'Running printf hello',
    status: 'started',
    toolName: 'CodexCommandExec',
    tool: {
      kind: 'terminal',
      protocol: 'bash',
      isExploreLike: true,
      command: 'printf hello',
    },
    payload: {
      args: { command: 'printf hello' },
      streamingOutput: 'hello',
    },
    ...overrides,
  }
}

function activeExploreItem(tool: ToolItem): InterleavedExploreItem {
  return {
    kind: 'interleaved-explore',
    key: 'work-1',
    runId: 'run-1',
    isActive: true,
    items: [tool],
  }
}

function completedExploreItem(tools: ToolItem[]): InterleavedExploreItem {
  return {
    kind: 'interleaved-explore',
    key: 'work-1',
    runId: 'run-1',
    isActive: false,
    items: tools,
  }
}

function liveEditTool(linesAdded: number, linesRemoved: number, status: ToolItem['status'] = 'streaming'): ToolItem {
  return {
    kind: 'tool',
    key: 'edit-1',
    runId: 'run-1',
    callId: 'edit-call-1',
    label: 'Applying patch',
    status,
    toolName: 'CodexApplyPatch',
    tool: {
      kind: 'edit',
      protocol: 'native',
      isExploreLike: false,
    },
    payload: {
      args: { path: 'index.html' },
      result: {
        success: {
          path: 'index.html',
          kind: 'modify',
          diffString: '@@ -1 +1 @@\n-old\n+new',
          linesAdded,
          linesRemoved,
        },
      },
    },
  }
}

describe('SharedInterleavedExploreView', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('keeps active shell command panels collapsed until the user expands them', async () => {
    await act(async () => {
      root.render(
        <SharedInterleavedExploreView
          item={activeExploreItem(commandTool())}
          isStreaming
        />,
      )
    })

    const button = () => container.querySelector<HTMLButtonElement>(
      '[data-streaming-style-part="interleaved-button"]',
    )
    const shellPanel = () => container.querySelector<HTMLElement>(
      '[data-streaming-style-part="interleaved-command-shell"]',
    )

    expect(button()?.getAttribute('aria-expanded')).toBe('false')
    expect(shellPanel()).toBeNull()

    await act(async () => {
      button()?.click()
    })

    expect(button()?.getAttribute('aria-expanded')).toBe('true')
    expect(shellPanel()?.textContent).toContain('$ printf hello')

    await act(async () => {
      button()?.click()
    })

    expect(button()?.getAttribute('aria-expanded')).toBe('false')
    expect(shellPanel()).toBeNull()
  })

  it('keeps active shell-backed search panels collapsed by default too', async () => {
    await act(async () => {
      root.render(
        <SharedInterleavedExploreView
          item={activeExploreItem(commandTool({
            label: 'Searching',
            toolName: 'CodexCommandExec',
            tool: {
              kind: 'grep',
              protocol: 'bash',
              isExploreLike: true,
              command: 'rg hello packages/chat-ui/src',
            },
            payload: {
              args: { command: 'rg hello packages/chat-ui/src' },
              streamingOutput: 'packages/chat-ui/src/index.ts:1:hello',
            },
          }))}
          isStreaming
        />,
      )
    })

    const button = container.querySelector<HTMLButtonElement>(
      '[data-streaming-style-part="interleaved-button"]',
    )

    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-streaming-style-part="interleaved-command-shell"]')).toBeNull()
  })

  it('keeps the parent edit header live and filename-specific while expanded', async () => {
    const renderEdit = async (linesAdded: number, linesRemoved: number, completed = false) => {
      await act(async () => {
        root.render(
          <SharedInterleavedExploreView
            item={completed
              ? completedExploreItem([liveEditTool(linesAdded, linesRemoved, 'completed')])
              : activeExploreItem(liveEditTool(linesAdded, linesRemoved))}
            isStreaming={!completed}
            renderTool={() => <div data-testid="diff-panel">diff</div>}
          />,
        )
      })
    }

    const header = () => container.querySelector<HTMLElement>(
      '[data-streaming-style-part="interleaved-button"]',
    )

    await renderEdit(83, 67)
    expect(header()?.textContent).toContain('Editing')
    expect(header()?.textContent).toContain('index.html')
    expect(header()?.querySelector('[aria-label="83"]')).not.toBeNull()
    expect(header()?.querySelector('[aria-label="67"]')).not.toBeNull()

    await act(async () => {
      header()?.click()
    })

    expect(header()?.getAttribute('aria-expanded')).toBe('true')
    expect(header()?.textContent).toContain('Editing')
    expect(header()?.textContent).toContain('index.html')
    expect(header()?.textContent).not.toContain('Edited file')

    await renderEdit(91, 67)
    expect(header()?.getAttribute('aria-expanded')).toBe('true')
    expect(header()?.querySelector('[aria-label="91"]')).not.toBeNull()
    expect(header()?.querySelector('[aria-label="67"]')).not.toBeNull()

    await renderEdit(105, 68, true)
    expect(header()?.textContent).toContain('Edited')
    expect(header()?.textContent).toContain('index.html')
    expect(header()?.textContent).not.toContain('Edited file')
  })

  it('uses the canonical kind from a single-file aggregate snapshot', async () => {
    const tool = liveEditTool(91, 67)
    tool.payload = {
      args: {
        path: 'index.html',
        content: '<main>replacement content</main>',
      },
      result: {
        success: {
          files: [{
            path: 'index.html',
            kind: 'modify',
            linesAdded: 91,
            linesRemoved: 67,
          }],
          linesAdded: 91,
          linesRemoved: 67,
        },
      },
    }

    await act(async () => {
      root.render(
        <SharedInterleavedExploreView
          item={activeExploreItem(tool)}
          isStreaming
        />,
      )
    })

    const header = container.querySelector<HTMLElement>(
      '[data-streaming-style-part="interleaved-button"]',
    )
    expect(header?.textContent).toContain('Editing')
    expect(header?.textContent).not.toContain('Creating')
    expect(header?.textContent).toContain('index.html')
  })

  it('keeps memory read subactions generic and lets each one expand to its content', async () => {
    await act(async () => {
      root.render(
        <SharedInterleavedExploreView
          item={completedExploreItem([
            {
              ...commandTool({
                key: 'memory-registry',
                callId: 'memory-registry-call',
                label: 'Reading MEMORY.md:1-120',
                status: 'completed',
                toolName: 'Bash',
                payload: {
                  args: {
                    command: "sed -n '1,120p' /Users/test/.codex/memories/MEMORY.md",
                  },
                  result: {
                    success: {
                      stdout: 'memory registry content',
                      stderr: '',
                      exitCode: 0,
                    },
                  },
                },
              }),
            },
            {
              ...commandTool({
                key: 'memory-rollout',
                callId: 'memory-rollout-call',
                label: 'Read rollout',
                status: 'completed',
                toolName: 'Read',
                tool: {
                  kind: 'read',
                  protocol: 'native',
                  isExploreLike: true,
                },
                payload: {
                  args: {
                    path: '/Users/test/.codex/memories/rollout_summaries/2026-06-04T06-30-41-000Z-chat-ui-edit-rows.md',
                  },
                  result: {
                    success: {
                      content: [{ type: 'text', text: 'rollout memory content' }],
                    },
                  },
                },
              }),
            },
          ])}
          isStreaming={false}
        />,
      )
    })

    const button = container.querySelector<HTMLButtonElement>(
      '[data-streaming-style-part="interleaved-button"]',
    )

    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(button?.textContent).toContain('Read memory')
    expect(container.textContent).not.toContain('memory registry content')
    expect(container.textContent).not.toContain('rollout memory content')

    await act(async () => {
      button?.click()
    })

    expect(button?.getAttribute('aria-expanded')).toBe('true')
    const memoryRows = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-streaming-style-part="interleaved-memory-title"]'),
    )
    expect(memoryRows.map((row) => row.textContent)).toEqual(['Read memory', 'Read memory'])
    expect(container.textContent).not.toContain('MEMORY.md')
    expect(container.textContent).not.toContain('rollout_summaries')

    await act(async () => {
      memoryRows[0]?.click()
    })

    expect(memoryRows[0]?.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('memory registry content')
    expect(container.textContent).not.toContain('rollout memory content')

    await act(async () => {
      memoryRows[1]?.click()
    })

    expect(memoryRows[1]?.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('rollout memory content')
  })

  it('keeps a single memory read expandable and shows failed read content', async () => {
    await act(async () => {
      root.render(
        <SharedInterleavedExploreView
          item={completedExploreItem([
            {
              ...commandTool({
                key: 'failed-memory-read',
                callId: 'failed-memory-read-call',
                label: 'Read memory',
                status: 'completed',
                toolName: 'Read',
                tool: {
                  kind: 'read',
                  protocol: 'native',
                  isExploreLike: true,
                },
                payload: {
                  args: {
                    path: '/Users/test/.codex/memories/MEMORY.md',
                  },
                  result: {
                    error: {
                      content: [{ type: 'text', text: 'memory read failed' }],
                    },
                  },
                },
              }),
            },
          ])}
          isStreaming={false}
        />,
      )
    })

    const button = container.querySelector<HTMLButtonElement>(
      '[data-streaming-style-part="interleaved-button"]',
    )

    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(button?.textContent).toContain('Read memory')

    await act(async () => {
      button?.click()
    })

    const memoryRow = container.querySelector<HTMLButtonElement>(
      '[data-streaming-style-part="interleaved-memory-title"]',
    )
    expect(button?.getAttribute('aria-expanded')).toBe('true')
    expect(memoryRow?.textContent).toBe('Read memory')

    await act(async () => {
      memoryRow?.click()
    })

    expect(memoryRow?.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('memory read failed')
  })
})
