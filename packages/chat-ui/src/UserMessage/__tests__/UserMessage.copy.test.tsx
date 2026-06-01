// @vitest-environment jsdom

import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { UserMessage } from '../UserMessage'

class ResizeObserverMock {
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
})
