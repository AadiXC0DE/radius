// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToolHostProvider } from '../../ToolHostContext'
import { PlanReplyCard } from '../ReplyCard'

const proposal = (proposalId: string) => ({
  proposalId,
  requestId: `request-${proposalId}`,
  provider: 'codex-bridge',
  interaction: 'after-turn' as const,
  state: 'awaiting-response' as const,
  actions: [
    { id: 'implement', label: 'Implement in the next turn', intent: 'accept' as const, primary: true },
    { id: 'revise', label: 'Revise the plan', intent: 'revise' as const, requiresGuidance: true },
    { id: 'dismiss', label: 'Dismiss', intent: 'dismiss' as const },
  ],
})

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
            <PlanReplyCard markdown="# Plan" proposal={proposal('plan-1')} />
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
      proposal: proposal('plan-1'),
      actionId: 'implement',
      markdown: '# Plan',
    })
  })

  it('does not duplicate a rapid Enter and click submission', async () => {
    await renderCard()
    const card = container.querySelector<HTMLElement>('[data-plan-reply-card]')
    const submitButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Implement in the next turn'))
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
      <PlanReplyCard markdown="# Plan 1" proposal={proposal('plan-1')} />,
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
      <PlanReplyCard markdown="# Plan 2" proposal={proposal('plan-2')} />,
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
      proposal: proposal('plan-2'),
      actionId: 'implement',
      markdown: '# Plan 2',
    })
  })

  it('only submits the card that receives Enter', async () => {
    await renderCard(
      <>
        <PlanReplyCard markdown="# Plan 1" proposal={proposal('plan-1')} />
        <PlanReplyCard markdown="# Plan 2" proposal={proposal('plan-2')} />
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
      proposal: proposal('plan-2'),
      actionId: 'implement',
      markdown: '# Plan 2',
    })
  })

  it('relays an edited plan as harness-owned reply data', async () => {
    await renderCard()
    const editButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Edit plan'))
    expect(editButton).not.toBeNull()

    await act(async () => {
      editButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    const editor = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit proposed plan"]')
    expect(editor).not.toBeNull()

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      valueSetter?.call(editor, '# Edited plan')
      editor?.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const card = container.querySelector<HTMLElement>('[data-plan-reply-card]')
    await act(async () => {
      card?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
      await Promise.resolve()
    })

    expect(onPlanReply).toHaveBeenCalledWith({
      proposal: proposal('plan-1'),
      actionId: 'implement',
      markdown: '# Plan',
      editedMarkdown: '# Edited plan',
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
