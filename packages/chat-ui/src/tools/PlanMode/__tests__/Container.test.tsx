// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { ToolItem } from '@inspector/chat-core'

import { ToolHostProvider } from '../../ToolHostContext'
import { PlanModeTool } from '../Container'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

function planModeItem(status: ToolItem['status']): ToolItem {
  return {
    kind: 'tool',
    key: 'plan-mode-1',
    runId: 'run-1',
    callId: 'plan-mode-call-1',
    label: status === 'completed' ? 'Entered plan mode' : 'Entering plan mode',
    status,
    toolName: 'EnterPlanMode',
  }
}

describe('PlanModeTool', () => {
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

  it('uses the shared transcript typography and a map icon', async () => {
    await act(async () => {
      root.render(
        <ToolHostProvider
          value={{ isGlobalStreaming: false, pendingMcpToolCalls: [], approvalMode: 'run_everything' }}
        >
          <PlanModeTool item={planModeItem('completed')} payload={undefined} />
        </ToolHostProvider>,
      )
    })

    expect(container.textContent).toBe('Entered plan mode')
    expect(container.firstElementChild?.classList.contains('text-sm')).toBe(true)
    expect(container.firstElementChild?.classList.contains('leading-5')).toBe(true)
    expect(container.querySelector('svg.lucide-map')).not.toBeNull()
  })
})
