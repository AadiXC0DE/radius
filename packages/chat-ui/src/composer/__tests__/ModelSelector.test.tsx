// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChatInputModelGroup } from '../composerTypes'
import { ModelSelector } from '../ModelSelector'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

const groupedModels: ReadonlyArray<ChatInputModelGroup> = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    options: [
      { id: 'opus-4.8', label: 'Opus 4.8', rank: 'Default' },
      { id: 'fable-5', label: 'Fable 5', rank: 'Featured' },
      { id: 'sonnet-5', label: 'Sonnet 5', rank: 'Featured' },
      { id: 'haiku-4.5', label: 'Haiku 4.5' },
    ],
  },
  {
    id: 'codex',
    label: 'Codex',
    options: [
      { id: 'gpt-5.5', label: 'GPT-5.5', rank: 'Default' },
      { id: 'gpt-5.4', label: 'GPT-5.4', rank: 'Featured' },
      { id: 'gpt-5.3', label: 'GPT-5.3' },
    ],
  },
]

describe('ModelSelector', () => {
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
    vi.restoreAllMocks()
  })

  it('selects grouped model rows by their visible number shortcuts', async () => {
    const onChange = vi.fn()

    await act(async () => {
      root.render(
        <ModelSelector
          value="opus-4.8"
          options={[]}
          groups={groupedModels}
          onChange={onChange}
          enableShortcut={false}
        />,
      )
    })

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Select model"]')
    expect(button).not.toBeNull()

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(document.body.textContent).toContain('More Models')
    expect(document.body.textContent).toContain('GPT-5.5')

    const shortcutEvent = new KeyboardEvent('keydown', {
      key: '4',
      bubbles: true,
      cancelable: true,
    })

    await act(async () => {
      document.dispatchEvent(shortcutEvent)
    })

    expect(shortcutEvent.defaultPrevented).toBe(true)
    expect(onChange).toHaveBeenCalledWith('gpt-5.5', {
      model: 'gpt-5.5',
      provider: 'codex',
      credentialSource: undefined,
      groupId: 'codex',
    })
  })
})
