// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ToolItem } from '@inspector/chat-core'

// The Claude glyph package transitively imports emoji-mart JSON data, which
// vitest cannot load without import attributes; the icon is irrelevant here.
vi.mock('@lobehub/icons', () => ({ Claude: () => null }))

import { SubagentTool } from '../Subagent/Container'
import { ToolHostProvider, useToolHostContext } from '../ToolHostContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

function subagentItem(status: ToolItem['status']): ToolItem {
  return {
    kind: 'tool',
    key: 'agent-1',
    runId: 'run-1',
    callId: 'agent-call-1',
    label: 'Running subagent: survey repo',
    status,
    toolName: 'Agent',
  }
}

function HostShim({ isGlobalStreaming, children }: { isGlobalStreaming: boolean; children: React.ReactNode }) {
  const defaults = useToolHostContext()
  return <ToolHostProvider value={{ ...defaults, isGlobalStreaming }}>{children}</ToolHostProvider>
}

describe('SubagentTool cancellation fallback', () => {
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

  const render = async (status: ToolItem['status'], isGlobalStreaming: boolean) => {
    await act(async () => {
      root.render(
        <HostShim isGlobalStreaming={isGlobalStreaming}>
          <SubagentTool item={subagentItem(status)} payload={undefined} />
        </HostShim>,
      )
    })
  }

  it('renders live while streaming', async () => {
    await render('started', true)
    expect(container.textContent).toContain('Running subagent: survey repo')
    expect(container.textContent).not.toContain('stopped')
  })

  it('renders stopped when the turn ended without completing the row', async () => {
    await render('started', false)
    expect(container.textContent).toContain('Running subagent: survey repo · stopped')
  })

  it('does not double-mark rows whose cancellation label already landed', async () => {
    await act(async () => {
      root.render(
        <HostShim isGlobalStreaming={false}>
          <SubagentTool
            item={{ ...subagentItem('cancelled'), label: 'Stopped background task: survey repo' }}
            payload={undefined}
          />
        </HostShim>,
      )
    })
    expect(container.textContent).toContain('Stopped background task: survey repo')
    expect(container.textContent).not.toContain('· stopped')
  })
})
