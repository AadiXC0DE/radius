// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { InterleavedExploreItem, ToolItem } from '@inspector/chat-core'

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
})
