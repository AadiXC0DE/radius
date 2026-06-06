// @vitest-environment jsdom

import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { UserMessage } from '../UserMessage'

const resizeObserverCallbacks: Array<() => void> = []

class ResizeObserverMock {
  constructor(callback: () => void) {
    resizeObserverCallbacks.push(callback)
  }
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('UserMessage copy button', () => {
  const writeText = vi.fn()
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    resizeObserverCallbacks.length = 0
    // Run rAF synchronously so the editor's overflow measurement is deterministic.
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0)
      return 0
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: ResizeObserverMock,
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    writeText.mockResolvedValue(undefined)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
    writeText.mockReset()
  })

  it('copies the host-provided full turn text instead of only the user bubble text', async () => {
    await act(async () => {
      root.render(
        <UserMessage
          text="User prompt only"
          copyText={'User: User prompt only\n\nAssistant: [Tool: browser_run]\nStatus: completed'}
          visualStyle="inline-start"
          providerOptions={[]}
          modelOptions={[]}
          turnIndex={0}
        />,
      )
    })

    const copyButton = container.querySelector<HTMLButtonElement>('button[aria-label="Copy message"]')
    expect(copyButton).not.toBeNull()
    await act(async () => {
      copyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(writeText).toHaveBeenCalledWith(
      'User: User prompt only\n\nAssistant: [Tool: browser_run]\nStatus: completed',
    )
  })

  it('collapses long sent messages at 20 lines and toggles expansion', async () => {
    await act(async () => {
      root.render(
        <UserMessage
          text="Long user prompt"
          visualStyle="inline-start"
          providerOptions={[]}
          modelOptions={[]}
          turnIndex={0}
        />,
      )
    })

    await act(async () => {
      await Promise.resolve()
      vi.runOnlyPendingTimers()
      await Promise.resolve()
    })

    const editorEl = container.querySelector<HTMLElement>('.ProseMirror')
    expect(editorEl).not.toBeNull()
    expect(editorEl?.style.maxHeight).toBe('480px')

    // Content clearly taller than the 480px clamp (beyond the sub-line tolerance).
    Object.defineProperty(editorEl, 'scrollHeight', {
      configurable: true,
      value: 600,
    })

    // The editor owns overflow measurement and reports it through a ResizeObserver;
    // simulate a size change by invoking the observer callbacks it registered.
    await act(async () => {
      resizeObserverCallbacks.forEach((callback) => callback())
      await Promise.resolve()
    })

    const showMoreButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Show more'))
    expect(showMoreButton).not.toBeNull()

    await act(async () => {
      showMoreButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await Promise.resolve()
      vi.runOnlyPendingTimers()
      await Promise.resolve()
    })

    const showLessButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Show less'))
    expect(editorEl?.style.maxHeight).toBe('none')
    expect(showLessButton).not.toBeNull()
  })
})
