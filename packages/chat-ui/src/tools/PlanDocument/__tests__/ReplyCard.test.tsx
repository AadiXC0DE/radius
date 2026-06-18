// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToolHostProvider } from '../../ToolHostContext'
import { PlanReplyCard } from '../ReplyCard'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('PlanReplyCard', () => {
  const onPlanReply = vi.fn()
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    onPlanReply.mockResolvedValue(undefined)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    onPlanReply.mockReset()
  })

  async function renderCard() {
    await act(async () => {
      root.render(
        <ToolHostProvider
          value={{
            isGlobalStreaming: false,
            pendingMcpToolCalls: [],
            approvalMode: 'run_everything',
            onPlanReply,
          }}
        >
          <PlanReplyCard markdown="# Plan" runId="run-1" callId="call-1" planKey="plan-1" />
        </ToolHostProvider>,
      )
    })
  }

  it('submits the selected plan action on plain Enter outside interactive controls', async () => {
    await renderCard()

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })

    await act(async () => {
      document.dispatchEvent(event)
      await Promise.resolve()
    })

    expect(event.defaultPrevented).toBe(true)
    expect(onPlanReply).toHaveBeenCalledTimes(1)
    expect(onPlanReply).toHaveBeenCalledWith({
      action: 'execute',
      markdown: '# Plan',
      runId: 'run-1',
      callId: 'call-1',
      planKey: 'plan-1',
    })
  })

  it('leaves Enter on interactive controls to their own handlers', async () => {
    await renderCard()

    const textarea = container.querySelector('textarea')
    expect(textarea).not.toBeNull()

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })

    await act(async () => {
      textarea?.dispatchEvent(event)
      await Promise.resolve()
    })

    expect(onPlanReply).not.toHaveBeenCalled()
  })
})
