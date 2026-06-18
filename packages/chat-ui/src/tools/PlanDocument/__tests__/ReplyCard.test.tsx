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

  async function renderCard(children?: React.ReactNode) {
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
          {children ?? (
            <PlanReplyCard markdown="# Plan" runId="run-1" callId="call-1" planKey="plan-1" />
          )}
        </ToolHostProvider>,
      )
    })
  }

  it('submits the selected plan action on plain Enter outside interactive controls', async () => {
    await renderCard()
    const card = container.querySelector<HTMLElement>('[data-plan-reply-card]')
    expect(card).not.toBeNull()

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })

    await act(async () => {
      card?.dispatchEvent(event)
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

  it('does not duplicate a rapid Enter and click submission', async () => {
    await renderCard()
    const card = container.querySelector<HTMLElement>('[data-plan-reply-card]')
    const submitButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Submit'))
    expect(card).not.toBeNull()
    expect(submitButton).not.toBeNull()

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })

    await act(async () => {
      card?.dispatchEvent(event)
      submitButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    expect(onPlanReply).toHaveBeenCalledTimes(1)
  })

  it('allows a new plan identity to submit after the prior plan was handled', async () => {
    await renderCard(
      <PlanReplyCard markdown="# Plan 1" runId="run-1" callId="call-1" planKey="plan-1" />,
    )
    const firstCard = container.querySelector<HTMLElement>('[data-plan-reply-card]')
    expect(firstCard).not.toBeNull()

    await act(async () => {
      firstCard?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
      await Promise.resolve()
    })

    await renderCard(
      <PlanReplyCard markdown="# Plan 2" runId="run-2" callId="call-2" planKey="plan-2" />,
    )
    const secondCard = container.querySelector<HTMLElement>('[data-plan-reply-card]')
    expect(secondCard).not.toBeNull()

    await act(async () => {
      secondCard?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
      await Promise.resolve()
    })

    expect(onPlanReply).toHaveBeenCalledTimes(2)
    expect(onPlanReply).toHaveBeenLastCalledWith({
      action: 'execute',
      markdown: '# Plan 2',
      runId: 'run-2',
      callId: 'call-2',
      planKey: 'plan-2',
    })
  })

  it('only submits the card that receives Enter', async () => {
    await renderCard(
      <>
        <PlanReplyCard markdown="# Plan 1" runId="run-1" callId="call-1" planKey="plan-1" />
        <PlanReplyCard markdown="# Plan 2" runId="run-2" callId="call-2" planKey="plan-2" />
      </>,
    )
    const cards = container.querySelectorAll<HTMLElement>('[data-plan-reply-card]')
    expect(cards.length).toBe(2)

    await act(async () => {
      cards[1]?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
      await Promise.resolve()
    })

    expect(onPlanReply).toHaveBeenCalledTimes(1)
    expect(onPlanReply).toHaveBeenCalledWith({
      action: 'execute',
      markdown: '# Plan 2',
      runId: 'run-2',
      callId: 'call-2',
      planKey: 'plan-2',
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
