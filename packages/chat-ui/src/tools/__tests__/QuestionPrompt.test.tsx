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

  async function renderCard() {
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
          <QuestionPromptCard item={QUESTION_ITEM} />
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

    expect(textarea.style.height).toBe('144px')
    expect(textarea.style.overflowY).toBe('auto')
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
})
