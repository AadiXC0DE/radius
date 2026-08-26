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

  it('uses one roomier card primitive for selected text and image attachments', async () => {
    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          attachments={{
            items: [
              {
                id: 'quote-1',
                kind: 'quote',
                title: 'selected context',
              },
              {
                id: 'image-1',
                kind: 'image',
                alt: 'Screenshot.png',
                previewUrl: 'data:image/png;base64,preview',
              },
            ],
          }}
        />,
      )
    })

    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-attachment-card="true"]'))
    expect(cards).toHaveLength(2)
    for (const card of cards) {
      expect(card.className).toContain('w-[220px]')
      expect(card.className).toContain('max-w-full')
      expect(card.className).not.toContain('min-h-14')
      expect(card.className).toContain('gap-3')
      expect(card.className).toContain('rounded-2xl')
      expect(card.className).toContain('bg-[var(--chat-attachment-card-bg,#f5f5f5)]')
      expect(card.className).not.toContain('bg-[var(--chat-surface-muted,#f5f5f5)]')
      expect(card.className).not.toContain('bg-neutral-100')
      expect(card.className).not.toContain('dark:bg-neutral-800')
      expect(card.className).toContain('px-3')
      expect(card.className).toContain('py-2')
      expect(card.className).toContain('shadow-none')
      expect(card.className).not.toContain('shadow-[0_2px_8px_rgba(15,23,42,0.13)]')
      expect(card.querySelector('[data-attachment-card-leading="true"]')?.className)
        .toContain('h-10 w-10')
      expect(card.querySelector('[data-attachment-card-leading="true"]')?.className)
        .toContain('bg-[var(--chat-attachment-icon-bg,#fff)]')
      expect(card.querySelector('[data-attachment-card-title="true"]')?.className)
        .toContain('text-[15px]')
      expect(card.querySelector('[data-attachment-card-title="true"]')?.className)
        .not.toContain('leading-5')
      expect(card.querySelector('[data-attachment-card-subtitle="true"]')?.className)
        .toContain('text-sm')
      expect(card.querySelector('[data-attachment-card-subtitle="true"]')?.className)
        .not.toContain('leading-5')
    }
  })

  it('uses the chat-reference geometry without shadows for side-chat page chips', async () => {
    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          attachments={{
            items: [
              {
                id: 'page-1',
                kind: 'page',
                title: 'Radius Chat conversation',
                subtitle: 'radius://chat/conversation-1',
                icon: <span aria-hidden="true">R</span>,
              },
              {
                id: 'page-2',
                kind: 'page',
                title: 'Docs',
                subtitle: 'docs.example.com',
                icon: <span aria-hidden="true">D</span>,
              },
            ],
          }}
        />,
      )
    })

    const pageCards = Array.from(container.querySelectorAll<HTMLElement>('.group\\/reference'))
    expect(pageCards).toHaveLength(2)
    for (const pageCard of pageCards) {
      expect(pageCard.className).toContain('w-[220px]')
      expect(pageCard.className).toContain('max-w-full')
      expect(pageCard.className).toContain('px-3')
      expect(pageCard.className).toContain('py-2')
      expect(pageCard.className).toContain('bg-[var(--chat-attachment-card-bg,#f5f5f5)]')
      expect(pageCard.className).not.toContain('bg-[var(--chat-surface-muted,#f5f5f5)]')
      expect(pageCard.className).not.toContain('bg-neutral-100')
      expect(pageCard.className).not.toContain('dark:bg-neutral-800')
      expect(pageCard.className).toContain('shadow-none')
      expect(pageCard.className).toContain('dark:shadow-none')
      expect(pageCard.className).not.toContain('shadow-[0_1px_2px_rgba(15,23,42,0.06)]')
      expect(pageCard.hasAttribute('data-attachment-card')).toBe(true)
      expect(pageCard.querySelector('[data-attachment-card-leading="true"]')?.className)
        .toContain('bg-[var(--chat-attachment-icon-bg,#fff)]')
    }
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
