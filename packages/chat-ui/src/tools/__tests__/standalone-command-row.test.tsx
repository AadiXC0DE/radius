// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolItem } from '@inspector/chat-core'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))

import { SharedAgentItemRenderer } from '../../agent-items/SharedAgentItemRenderer'
import { ToolEventRenderer } from '../ToolEventRenderer'
import { ToolHostProvider } from '../ToolHostContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

// A Claude Code command after its approval prompt was answered: the prompt is
// gone, but the command was never part of an interleaved group.
const approvedCommand: ToolItem = {
  kind: 'tool',
  key: 'tool-run-3',
  runId: 'run',
  callId: 'call-1',
  label: 'Running command',
  status: 'completed',
  toolName: 'Bash',
  tool: { kind: 'terminal', protocol: 'bash', isExploreLike: false, command: 'pnpm test' },
  payload: {
    args: { command: 'pnpm test' },
    result: { success: { stdout: '12 passed\n', exitCode: 0 } },
  },
}

// A command from a journal recorded before tool metadata existed.
const journaledCommand: ToolItem = {
  kind: 'tool',
  key: 'tool-run-4',
  runId: 'run',
  callId: 'call-2',
  label: 'Running command',
  status: 'completed',
  toolName: 'run_terminal_cmd',
  payload: {
    args: { command: 'git status' },
    result: { success: { output: 'nothing to commit\n' } },
  },
}

describe('commands outside an interleaved group', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function render(element: React.ReactElement) {
    act(() => {
      root.render(
        <ToolHostProvider value={{ isGlobalStreaming: false, pendingMcpToolCalls: [] }}>
          {element}
        </ToolHostProvider>,
      )
    })
  }

  // Same header a finished one-command group gets in a live turn; the command
  // itself shows in the panel.
  function expectRanRow(command: string, output: string) {
    const row = container.querySelector<HTMLButtonElement>('button[aria-expanded]')
    expect(row?.textContent).toBe('Ran 1 command')
    expect(row?.getAttribute('aria-expanded')).toBe('false')
    expect(container.textContent).not.toContain(output)

    act(() => row!.click())
    expect(row!.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain(`$ ${command}`)
    expect(container.textContent).toContain(output)

    act(() => row!.click())
    expect(row!.getAttribute('aria-expanded')).toBe('false')
  }

  it('renders an approved command as a one-command group with its output panel', () => {
    render(<ToolEventRenderer item={approvedCommand} />)
    expectRanRow('pnpm test', '12 passed')
  })

  it('renders a journaled terminal call the same way', () => {
    render(<ToolEventRenderer item={journaledCommand} />)
    expectRanRow('git status', 'nothing to commit')
  })

  it('renders shell calls in SharedAgentItemRenderer the same way', () => {
    render(<SharedAgentItemRenderer item={{ ...journaledCommand, toolName: 'bash' }} />)
    expectRanRow('git status', 'nothing to commit')
  })
})
