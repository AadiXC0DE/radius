// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ToolItem } from '@inspector/chat-core'

// The icon packages are irrelevant to these status-row behavior tests.
vi.mock('@lobehub/icons', () => ({ Claude: () => null }))
vi.mock('@inspector/brand-icons', () => ({
  Claude: () => null,
  Cursor: () => null,
  OpenAI: () => null,
  Radius: () => null,
  ZLM: () => null,
}))

import { SubagentTool } from '../Subagent/Container'
import { BackgroundWaitTool } from '../BackgroundWait/Container'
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

  const render = async (
    status: ToolItem['status'],
    isGlobalStreaming: boolean,
    payload?: unknown,
    label?: string,
  ) => {
    await act(async () => {
      root.render(
        <HostShim isGlobalStreaming={isGlobalStreaming}>
          <SubagentTool
            item={{ ...subagentItem(status), ...(label ? { label } : {}) }}
            payload={payload}
          />
        </HostShim>,
      )
    })
  }

  it('renders live while streaming', async () => {
    await render('started', true)
    expect(container.textContent).toContain('Running subagent: survey repo')
    expect(container.textContent).not.toContain('stopped')
  })

  it('fits the actual row instead of subtracting a second viewport gutter in split panes', async () => {
    await render('started', true)
    expect(container.innerHTML).not.toContain('100vw')
    expect(container.querySelector('span.max-w-full.min-w-0')).not.toBeNull()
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

  it('keeps failed background-task rows neutral like other transcript events', async () => {
    await render(
      'completed',
      false,
      { result: { error: { message: 'Virtual display launch failed' } } },
      'Background task failed: Launch the probed build on the virtual display',
    )

    expect(container.textContent).toContain('Background task failed: Launch the probed build on the virtual display')
    expect(container.querySelector('[class*="text-red-"]')).toBeNull()
    expect(container.querySelector('.text-neutral-400')).not.toBeNull()
  })

  it('keeps settled background-wait failure announcements neutral', async () => {
    const item = {
      ...subagentItem('completed'),
      label: 'Background task failed: Launch the probed build on the virtual display',
    }

    await act(async () => {
      root.render(
        <BackgroundWaitTool
          item={item}
          payload={{ result: { error: { message: 'Virtual display launch failed' } } }}
          tasks={[{ id: 'agent-call-1', description: 'Launch the probed build on the virtual display' }]}
        />,
      )
    })

    expect(container.textContent).toContain('Background task failed: Launch the probed build on the virtual display')
    expect(container.querySelector('[class*="text-red-"]')).toBeNull()
    expect(container.querySelector('.text-neutral-400')).not.toBeNull()
  })
})
