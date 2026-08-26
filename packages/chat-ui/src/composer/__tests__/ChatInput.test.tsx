// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../TipTapEditor', async () => {
  const ReactModule = await import('react')
  return {
    TipTapEditor: ({ value, onChange, onKeyDown }: {
      value: string
      onChange: (value: string) => void
      onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
    }) => ReactModule.createElement('textarea', {
      'aria-label': 'Chat input',
      value,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => onChange(event.target.value),
      onKeyDown,
    }),
  }
})

import { ChatInput } from '../ChatInput'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('ChatInput runtime controls', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('submits a selected-text attachment with an empty editor on Enter', async () => {
    const onSendWithContent = vi.fn()

    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          attachments={{
            items: [{
              id: 'quote-1',
              kind: 'quote',
              title: 'selected context',
              countsForSubmit: true,
            }],
          }}
          editor={{ onSendWithContent }}
        />,
      )
    })

    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Chat input"]')
    expect(input).not.toBeNull()
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(onSendWithContent).toHaveBeenCalledWith({ text: '', html: '' })
  })

  it('cycles from Extra High to Max only when the selected model advertises Max', async () => {
    const onIntelligenceChange = vi.fn()

    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          models={{
            value: 'claude-code/opus-5',
            options: [{ id: 'claude-code/opus-5', label: 'Opus 5' }],
            groups: [{
              id: 'claude-code',
              label: 'Claude Code',
              options: [{ id: 'claude-code/opus-5', label: 'Opus 5' }],
            }],
            enableShortcut: true,
          }}
          intelligence={{
            value: 'xhigh',
            options: [
              { id: 'off', label: 'Off' },
              { id: 'low', label: 'Low' },
              { id: 'medium', label: 'Medium' },
              { id: 'high', label: 'High' },
              { id: 'xhigh', label: 'Extra High' },
              { id: 'max', label: 'Max' },
            ],
            onChange: onIntelligenceChange,
          }}
        />,
      )
    })

    expect(container.querySelector('button[aria-label="Adjust thinking level: Extra High"]')).not.toBeNull()

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 't',
        code: 'KeyT',
        altKey: true,
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(onIntelligenceChange).toHaveBeenLastCalledWith('max')
    expect(container.querySelector('button[aria-label="Adjust thinking level: Max"]')).not.toBeNull()

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'T',
        code: 'KeyT',
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(onIntelligenceChange).toHaveBeenLastCalledWith('xhigh')
  })
})
