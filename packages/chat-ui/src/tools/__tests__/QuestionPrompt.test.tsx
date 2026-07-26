// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ToolItem } from '@inspector/chat-core'

import { QuestionPromptCard } from '../QuestionPrompt'
import { ToolHostProvider } from '../ToolHostContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

const QUESTION_ITEM: ToolItem = {
  kind: 'tool',
  key: 'question-1',
  runId: 'run-1',
  callId: 'call-1',
  label: 'Asking a question',
  toolName: 'AskUserQuestion',
  status: 'pending',
  permissionRequest: {
    kind: 'question',
    permissionId: 'permission-1',
    requestId: 'request-1',
    provider: 'claude-code',
    summary: 'How should this work?',
    questions: [{
      question: 'How should this work?',
      header: 'Behavior',
      options: [{ label: 'Use the default' }],
    }],
    decisions: [
      { id: 'allow_once', label: 'Submit answers' },
      { id: 'deny', label: 'Chat instead' },
    ],
  },
}

const SECRET_QUESTION_ITEM: ToolItem = {
  ...QUESTION_ITEM,
  key: 'question-secret',
  callId: 'call-secret',
  permissionRequest: {
    ...QUESTION_ITEM.permissionRequest!,
    permissionId: 'permission-secret',
    provider: 'codex',
    questions: [{
      question: 'Enter the temporary token',
      answerKey: 'token',
      header: 'Token',
      options: [],
      isSecret: true,
    }],
  },
}

describe('QuestionPromptCard', () => {
  const onPermissionReply = vi.fn()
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
    onPermissionReply.mockReset()
  })

  async function renderCard(item: ToolItem = QUESTION_ITEM) {
    await act(async () => {
      root.render(
        <ToolHostProvider
          value={{
            isGlobalStreaming: false,
            pendingMcpToolCalls: [],
            approvalMode: 'run_everything',
            onPermissionReply,
          }}
        >
          <QuestionPromptCard item={item} />
        </ToolHostProvider>,
      )
    })
  }

  function replaceTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    setter?.call(textarea, value)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  it('auto-grows multiline Other answers and scrolls after six lines', async () => {
    await renderCard()
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Other answer"]')
    expect(textarea).not.toBeNull()
    if (!textarea) return

    let scrollHeight = 72
    Object.defineProperty(textarea, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeight,
    })

    await act(async () => {
      replaceTextareaValue(textarea, 'First line\nSecond line\nThird line')
    })

    expect(textarea.style.height).toBe('72px')
    expect(textarea.style.overflowY).toBe('hidden')

    scrollHeight = 240
    await act(async () => {
      replaceTextareaValue(textarea, `${textarea.value}\nFourth line`)
    })

    expect(textarea.style.height).toBe('120px')
    expect(textarea.style.overflowY).toBe('auto')
  })

  it('uses the compact shared action-card surface', async () => {
    await renderCard()
    const card = container.querySelector<HTMLElement>('[data-question-prompt-card]')

    expect(card?.classList.contains('rounded-2xl')).toBe(true)
    expect(card?.classList.contains('p-2')).toBe(true)
    expect(card?.className).not.toContain('rounded-[1.35rem]')
  })

  it('focuses the question card on mount and when its chat surface regains focus', async () => {
    const outsideButton = document.createElement('button')
    document.body.appendChild(outsideButton)

    await renderCard()
    const card = container.querySelector<HTMLElement>('[data-question-prompt-card]')
    expect(document.activeElement).toBe(card)

    outsideButton.focus()
    expect(document.activeElement).toBe(outsideButton)
    await act(async () => {
      window.dispatchEvent(new FocusEvent('focus'))
    })
    expect(document.activeElement).toBe(card)

    outsideButton.remove()
  })

  it('preserves focus inside the question card when its surface regains focus', async () => {
    await renderCard()
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Other answer"]')
    await act(async () => {
      textarea?.focus()
    })

    await act(async () => {
      window.dispatchEvent(new FocusEvent('focus'))
    })

    expect(document.activeElement).toBe(textarea)
  })

  it('accepts an answer immediately after its chat surface regains focus', async () => {
    const outsideButton = document.createElement('button')
    document.body.appendChild(outsideButton)
    await renderCard()
    outsideButton.focus()

    await act(async () => {
      window.dispatchEvent(new FocusEvent('focus'))
    })
    const card = container.querySelector<HTMLElement>('[data-question-prompt-card]')
    expect(document.activeElement).toBe(card)

    await act(async () => {
      card?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
    })
    await act(async () => {
      card?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
      await Promise.resolve()
    })

    expect(onPermissionReply).toHaveBeenCalledWith({
      permissionId: 'permission-1',
      requestId: 'request-1',
      decision: 'allow_once',
      answers: { 'How should this work?': 'Use the default' },
    })
    outsideButton.remove()
  })

  it('moves up from a populated Other answer and lets Enter choose an option', async () => {
    await renderCard()
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Other answer"]')
    expect(textarea).not.toBeNull()
    if (!textarea) return

    await act(async () => {
      textarea.focus()
      replaceTextareaValue(textarea, 'Use something custom')
    })

    const arrowUp = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      textarea.dispatchEvent(arrowUp)
    })

    expect(arrowUp.defaultPrevented).toBe(true)
    expect(document.activeElement).not.toBe(textarea)

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    })
    expect(textarea.value).toBe('')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    })
    expect(onPermissionReply).toHaveBeenCalledWith({
      permissionId: 'permission-1',
      requestId: 'request-1',
      decision: 'allow_once',
      answers: { 'How should this work?': 'Use the default' },
    })
  })

  it('leaves Shift+Enter to the Other textarea', async () => {
    await renderCard()
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Other answer"]')
    expect(textarea).not.toBeNull()

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })

    await act(async () => {
      textarea?.dispatchEvent(event)
    })

    expect(event.defaultPrevented).toBe(false)
    expect(onPermissionReply).not.toHaveBeenCalled()
  })

  it('masks secret answers and replies with the provider answer key', async () => {
    await renderCard(SECRET_QUESTION_ITEM)
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Secret answer"]')
    expect(input?.type).toBe('password')
    if (!input) return

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, 'transient-secret')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submit = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Submit')
    expect(submit).not.toBeNull()
    await act(async () => {
      submit?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })

    expect(onPermissionReply).toHaveBeenCalledWith({
      permissionId: 'permission-secret',
      requestId: 'request-1',
      decision: 'allow_once',
      answers: { token: 'transient-secret' },
    })
  })

  it('keeps answers and allows retry when the harness rejects delivery', async () => {
    onPermissionReply
      .mockResolvedValueOnce({ ok: false, error: 'Codex did not accept the response.' })
      .mockResolvedValueOnce({ ok: true })
    await renderCard()

    const option = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Use the default'))
    await act(async () => {
      option?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    const submit = () => Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Submit')

    await act(async () => {
      submit()?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Codex did not accept the response.')
    expect(submit()?.disabled).toBe(false)

    await act(async () => {
      submit()?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    expect(onPermissionReply).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})
