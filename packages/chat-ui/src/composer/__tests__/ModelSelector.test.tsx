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

function createRect({
  left,
  right,
  top = 0,
  bottom = top,
}: {
  left: number
  right: number
  top?: number
  bottom?: number
}): DOMRect {
  return {
    x: left,
    y: top,
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top,
    toJSON: () => ({}),
  } as DOMRect
}

describe('ModelSelector', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })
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

  it('sets the grouped default model from a row star without selecting the model', async () => {
    const onChange = vi.fn()
    const onDefaultModelChange = vi.fn()

    await act(async () => {
      root.render(
        <ModelSelector
          value="opus-4.8"
          defaultModel="opus-4.8"
          options={[]}
          groups={groupedModels}
          onChange={onChange}
          onDefaultModelChange={onDefaultModelChange}
          enableShortcut={false}
        />,
      )
    })

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Select model"]')
    expect(button).not.toBeNull()

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const starButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Set GPT-5.5 as default model"]',
    )
    expect(starButton).not.toBeNull()

    await act(async () => {
      starButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })

    expect(onDefaultModelChange).toHaveBeenCalledWith('gpt-5.5', {
      model: 'gpt-5.5',
      provider: 'codex',
      credentialSource: undefined,
      groupId: 'codex',
    })
    expect(onChange).not.toHaveBeenCalled()
    expect(document.body.querySelector('#model-selector-dropdown')).not.toBeNull()
    expect(document.body.querySelector('button[aria-label="GPT-5.5 is the default model"]')).not.toBeNull()
  })

  it('keeps grouped menus inside the configured horizontal boundary', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1200,
    })
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 900,
    })

    await act(async () => {
      root.render(
        <div data-model-boundary="">
          <ModelSelector
            value="opus-4.8"
            options={[]}
            groups={groupedModels}
            enableShortcut={false}
            menuBoundarySelector="[data-model-boundary]"
          />
        </div>,
      )
    })

    const boundary = container.querySelector<HTMLElement>('[data-model-boundary]')
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Select model"]')
    expect(boundary).not.toBeNull()
    expect(button).not.toBeNull()

    vi.spyOn(boundary!, 'getBoundingClientRect').mockReturnValue(createRect({
      left: 700,
      right: 1100,
      top: 0,
      bottom: 900,
    }))
    vi.spyOn(button!, 'getBoundingClientRect').mockReturnValue(createRect({
      left: 930,
      right: 1010,
      top: 700,
      bottom: 732,
    }))

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const dropdown = document.body.querySelector<HTMLElement>('#model-selector-dropdown')
    expect(dropdown).not.toBeNull()
    const dropdownLeft = Number.parseFloat(dropdown!.style.left)
    expect(dropdownLeft).toBe(800)

    const moreModelsButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .find((candidate) => candidate.textContent?.includes('More Models'))
    expect(moreModelsButton).not.toBeNull()

    vi.spyOn(moreModelsButton!, 'getBoundingClientRect').mockReturnValue(createRect({
      left: 800,
      right: 1088,
      top: 760,
      bottom: 796,
    }))

    await act(async () => {
      moreModelsButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const submenu = document.body.querySelector<HTMLElement>('#model-settings-submenu')
    expect(submenu).not.toBeNull()
    const submenuLeft = Number.parseFloat(submenu!.style.left)
    expect(submenuLeft).toBeGreaterThanOrEqual(708)
    expect(submenuLeft + 264).toBeLessThanOrEqual(1092)
  })

  it('places model detail cards above rows when the boundary has no horizontal room', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1200,
    })
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 900,
    })

    await act(async () => {
      root.render(
        <div data-model-boundary="">
          <ModelSelector
            value="opus-4.8"
            options={[]}
            groups={groupedModels}
            enableShortcut={false}
            menuBoundarySelector="[data-model-boundary]"
          />
        </div>,
      )
    })

    const boundary = container.querySelector<HTMLElement>('[data-model-boundary]')
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Select model"]')
    expect(boundary).not.toBeNull()
    expect(button).not.toBeNull()

    vi.spyOn(boundary!, 'getBoundingClientRect').mockReturnValue(createRect({
      left: 700,
      right: 1100,
      top: 0,
      bottom: 900,
    }))
    vi.spyOn(button!, 'getBoundingClientRect').mockReturnValue(createRect({
      left: 930,
      right: 1010,
      top: 700,
      bottom: 732,
    }))

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const detailRowButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .find((candidate) => candidate.textContent?.includes('GPT-5.5'))
    expect(detailRowButton).not.toBeNull()
    const detailRow = detailRowButton!.parentElement as HTMLElement | null
    expect(detailRow).not.toBeNull()

    vi.spyOn(detailRow!, 'getBoundingClientRect').mockReturnValue(createRect({
      left: 800,
      right: 1088,
      top: 620,
      bottom: 656,
    }))

    await act(async () => {
      detailRow?.dispatchEvent(new MouseEvent('mouseover', {
        bubbles: true,
        relatedTarget: document.body,
      }))
    })

    const tooltip = document.body.querySelector<HTMLElement>('#model-selector-tooltip')
    expect(tooltip).not.toBeNull()
    expect(Number.parseFloat(tooltip!.style.top)).toBe(472)
    expect(Number.parseFloat(tooltip!.style.left)).toBe(800)
  })
})
