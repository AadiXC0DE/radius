// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@inspector/ui', async () => {
  const ReactModule = await import('react')
  const Icon = (props: React.HTMLAttributes<HTMLSpanElement>) => ReactModule.createElement('span', props)
  return {
    Button: ReactModule.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(
      (props, ref) => ReactModule.createElement('button', { ...props, ref }),
    ),
    Claude: Icon,
    Cursor: Icon,
    OpenAI: Icon,
    Radius: Icon,
    ZLM: Icon,
    cn: (...values: unknown[]) => values.flat(Infinity).filter((value) => typeof value === 'string').join(' '),
  }
})

vi.mock('../TipTapEditor', async () => {
  const ReactModule = await import('react')
  return {
    TipTapEditor: ({ value, htmlValue, onChange, onContentChange, onEditorReady, onKeyDown }: {
      value: string
      htmlValue?: string
      onChange: (value: string) => void
      onContentChange?: (content: { text: string; html: string }) => void
      onEditorReady?: (editor: unknown) => void
      onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
    }) => {
      const valueRef = ReactModule.useRef(value)
      const htmlRef = ReactModule.useRef(htmlValue ?? '')
      const textareaRef = ReactModule.useRef<HTMLTextAreaElement | null>(null)
      const callbacksRef = ReactModule.useRef({ onChange, onContentChange })
      valueRef.current = value
      htmlRef.current = htmlValue ?? htmlRef.current
      callbacksRef.current = { onChange, onContentChange }

      const editor = ReactModule.useMemo(() => ({
        state: {
          selection: {
            get empty() {
              const textarea = textareaRef.current
              return !textarea || textarea.selectionStart === textarea.selectionEnd
            },
          },
        },
        view: {
          endOfTextblock: (direction: 'up' | 'down') => {
            const textarea = textareaRef.current
            const text = valueRef.current
            const position = textarea?.selectionStart ?? text.length
            return direction === 'up'
              ? !text.slice(0, position).includes('\n')
              : !text.slice(position).includes('\n')
          },
        },
        getText: () => valueRef.current,
        getHTML: () => htmlRef.current,
        commands: {
          setContent: (content: string, options?: { emitUpdate?: boolean }) => {
            const element = document.createElement('div')
            element.innerHTML = content
            const nextText = element.textContent ?? ''
            valueRef.current = nextText
            htmlRef.current = content
            if (options?.emitUpdate !== false) {
              callbacksRef.current.onChange(nextText)
              callbacksRef.current.onContentChange?.({ text: nextText, html: content })
            }
            return true
          },
          focus: () => true,
        },
        can: () => ({ undo: () => false, redo: () => false }),
      }), [])

      ReactModule.useEffect(() => {
        onEditorReady?.(editor)
      }, [editor, onEditorReady])

      return ReactModule.createElement('textarea', {
        ref: textareaRef,
        'aria-label': 'Chat input',
        value,
        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
          const nextValue = event.target.value
          valueRef.current = nextValue
          htmlRef.current = nextValue
          onChange(nextValue)
          onContentChange?.({ text: nextValue, html: nextValue })
        },
        onKeyDown,
      })
    },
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

  it('renders activity and queued messages in one above-composer stack', async () => {
    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          activityContent={<div data-testid="plan-progress">Step 2 / 3</div>}
          queue={{
            messages: [{ id: 'queued-1', text: 'Run the verification suite' }],
          }}
        />,
      )
    })

    const aboveComposerStack = container.querySelector<HTMLElement>('[data-chat-above-composer-stack]')
    const inputDropZone = container.querySelector<HTMLElement>('[data-chat-input-drop-zone]')
    const activity = container.querySelector<HTMLElement>('[data-chat-composer-activity]')
    const queuedMessage = container.querySelector<HTMLElement>('[data-chat-queued-message]')
    const inputShellAnchor = container.querySelector<HTMLElement>('[data-chat-input-shell-anchor]')
    const inputBacking = container.querySelector<HTMLElement>('[data-chat-input-backing]')
    const inputShell = container.querySelector<HTMLElement>('[data-chat-input-shell]')

    expect(aboveComposerStack).not.toBeNull()
    expect(inputDropZone?.className).toContain('pointer-events-none')
    expect(activity).not.toBeNull()
    expect(queuedMessage).not.toBeNull()
    expect(aboveComposerStack?.className).toContain('relative')
    expect(aboveComposerStack?.className).toContain('pointer-events-none')
    expect(aboveComposerStack?.className).not.toContain('pointer-events-auto')
    expect(queuedMessage?.parentElement?.className).toContain('pointer-events-auto')
    expect(aboveComposerStack?.className).not.toContain('absolute')
    expect(aboveComposerStack?.className).not.toContain('bottom-full')
    expect(aboveComposerStack?.contains(activity)).toBe(true)
    expect(aboveComposerStack?.contains(queuedMessage)).toBe(true)
    expect(activity?.compareDocumentPosition(queuedMessage as Node) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy()
    expect(inputShellAnchor?.contains(inputBacking)).toBe(true)
    expect(inputShellAnchor?.contains(inputShell)).toBe(true)
    expect(inputShell?.className).toContain('pointer-events-auto')
    expect(inputShellAnchor?.contains(aboveComposerStack)).toBe(false)
  })

  it('shows the plan suggestion when there is no above-composer activity', async () => {
    await act(async () => {
      root.render(
        <ChatInput
          value="make a plan for this change"
          onChange={() => {}}
          activityContent={null}
          providers={{
            value: 'agent',
            presentation: 'plan-toggle',
            options: [
              { id: 'agent', label: 'Agent' },
              { id: 'plan', label: 'Plan' },
            ],
          }}
        />,
      )
    })

    expect(container.textContent).toContain('to use Plan Mode')
    expect(container.querySelector('[data-chat-above-composer-stack]')).toBeNull()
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

  it('cycles through prompt history and restores the scratch draft', async () => {
    function Harness() {
      const [value, setValue] = React.useState('unfinished draft')
      return (
        <ChatInput
          value={value}
          onChange={setValue}
          promptHistory={{
            scopeKey: 'conversation-1',
            entries: [
              { id: 'first', text: 'first prompt' },
              { id: 'second', text: 'second prompt' },
            ],
          }}
        />
      )
    }

    await act(async () => root.render(<Harness />))
    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Chat input"]')

    const press = async (key: string) => {
      await act(async () => {
        input?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      })
    }

    await press('ArrowUp')
    expect(input?.value).toBe('second prompt')
    await press('ArrowUp')
    expect(input?.value).toBe('first prompt')
    await press('ArrowDown')
    expect(input?.value).toBe('second prompt')
    await press('ArrowDown')
    expect(input?.value).toBe('unfinished draft')
  })

  it('edits the newest queued message before navigating prompt history', async () => {
    const onEdit = vi.fn()

    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          queue={{
            messages: [
              { id: 'queued-first', text: 'first' },
              { id: 'queued-last', text: 'last' },
            ],
            onEdit,
          }}
          promptHistory={{
            scopeKey: 'conversation-1',
            entries: [{ id: 'history', text: 'sent prompt' }],
          }}
        />,
      )
    })

    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Chat input"]')
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        repeat: true,
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledWith('queued-last')
  })

  it('recalls only one queued message until that edited draft is submitted', async () => {
    const editedIds: string[] = []

    function Harness() {
      const [value, setValue] = React.useState('')
      const [messages, setMessages] = React.useState([
        { id: 'queued-first', text: 'hey' },
        { id: 'queued-last', text: 'what is this' },
      ])
      return (
        <ChatInput
          value={value}
          onChange={setValue}
          queue={{
            messages,
            onEdit: (id) => {
              editedIds.push(id)
              const message = messages.find((candidate) => candidate.id === id)
              if (message) {
                setValue((current) => [message.text, current].filter(Boolean).join('\n'))
              }
              setMessages((current) => current.filter((message) => message.id !== id))
            },
          }}
        />
      )
    }

    await act(async () => root.render(<Harness />))
    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Chat input"]')

    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
    })
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(editedIds).toEqual(['queued-last'])
    expect(input?.value).toBe('what is this')
  })

  it('leaves multiline interior arrow keys to native caret movement', async () => {
    const onEdit = vi.fn()

    function Harness() {
      const [value, setValue] = React.useState('first line\nsecond line\nthird line')
      return (
        <ChatInput
          value={value}
          onChange={setValue}
          queue={{
            messages: [{ id: 'queued-last', text: 'queued prompt' }],
            onEdit,
          }}
          promptHistory={{
            scopeKey: 'conversation-1',
            entries: [{ id: 'history', text: 'history prompt' }],
          }}
        />
      )
    }

    await act(async () => root.render(<Harness />))
    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Chat input"]')
    input?.setSelectionRange(14, 14)

    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(onEdit).not.toHaveBeenCalled()
    expect(input?.value).toBe('first line\nsecond line\nthird line')

    input?.setSelectionRange(3, 3)
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
    })
    expect(onEdit).toHaveBeenCalledWith('queued-last')
  })

  it('only enables the edit action for the newest queued message', async () => {
    const onEdit = vi.fn()

    await act(async () => {
      root.render(
        <ChatInput
          value=""
          onChange={() => {}}
          queue={{
            messages: [
              { id: 'queued-first', text: 'first' },
              { id: 'queued-last', text: 'last' },
            ],
            onEdit,
          }}
        />,
      )
    })

    const rows = container.querySelectorAll<HTMLElement>('[data-chat-queued-message]')
    await act(async () => {
      rows[0]?.querySelector<HTMLButtonElement>('button[aria-label="Queued message actions"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    expect(container.querySelector<HTMLButtonElement>('[data-chat-queued-message-edit]')?.disabled).toBe(true)

    await act(async () => {
      rows[1]?.querySelector<HTMLButtonElement>('button[aria-label="Queued message actions"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    const editButton = container.querySelector<HTMLButtonElement>('[data-chat-queued-message-edit]')
    expect(editButton?.disabled).toBe(false)
    await act(async () => {
      editButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    expect(onEdit).toHaveBeenCalledWith('queued-last')

    await act(async () => {
      rows[1]?.querySelector<HTMLButtonElement>('button[aria-label="Queued message actions"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    expect(container.querySelector<HTMLButtonElement>('[data-chat-queued-message-edit]')?.disabled).toBe(true)
  })

  it('resets history navigation after the user edits a recalled prompt', async () => {
    function Harness() {
      const [value, setValue] = React.useState('')
      return (
        <ChatInput
          value={value}
          onChange={setValue}
          promptHistory={{
            scopeKey: 'conversation-1',
            entries: [
              { id: 'first', text: 'first prompt' },
              { id: 'second', text: 'second prompt' },
            ],
          }}
        />
      )
    }

    await act(async () => root.render(<Harness />))
    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Chat input"]')

    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
    })
    expect(input?.value).toBe('second prompt')

    await act(async () => {
      if (!input) return
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(input, 'edited prompt')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(input?.value).toBe('edited prompt')

    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      }))
    })
    expect(input?.value).toBe('second prompt')
  })
})
