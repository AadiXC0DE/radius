// @vitest-environment jsdom

import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentEventPayloadWrapper } from '../AgentEventPayloadWrapper'
import { AgentStreamingContext } from '../../contexts/AgentStreamingContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('AgentEventPayloadWrapper', () => {
  const writeText = vi.fn()
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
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
    writeText.mockReset()
  })

  it('leaves right-click to the native context menu without copying the raw event payload', async () => {
    await act(async () => {
      root.render(
        <AgentEventPayloadWrapper
          item={{
            kind: 'tool',
            payload: { args: { command: 'secret debug command' } },
          }}
        >
          <div>Tool result</div>
        </AgentEventPayloadWrapper>,
      )
    })

    const wrapper = container.querySelector<HTMLElement>('[data-agent-event-kind="tool"]')
    expect(wrapper).not.toBeNull()

    const contextMenu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
    })
    wrapper?.dispatchEvent(contextMenu)

    expect(contextMenu.defaultPrevented).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('Copied')
  })

  describe('entrance fade', () => {
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const streamingContext = { isStreaming: true } as React.ContextType<typeof AgentStreamingContext>
    const renderStreamingItem = () => {
      root.render(
        <AgentStreamingContext.Provider value={streamingContext}>
          <AgentEventPayloadWrapper item={{ kind: 'assistant' }}>
            <p>Paragraph</p>
          </AgentEventPayloadWrapper>
        </AgentStreamingContext.Provider>,
      )
    }
    const wrapper = () => container.querySelector<HTMLElement>('[data-agent-event-kind="assistant"]')

    afterEach(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    })

    it('fades in a new item that mounts while the document is visible', async () => {
      await act(async () => renderStreamingItem())
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(true)
    })

    it('does not fade an item that mounts while the document is hidden', async () => {
      await act(async () => setVisibility('hidden'))
      await act(async () => renderStreamingItem())
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(false)

      // Returning to the tab must not start the fade retroactively either.
      await act(async () => setVisibility('visible'))
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(false)
    })

    it('drops a fade that was still pending when the tab was hidden', async () => {
      await act(async () => renderStreamingItem())
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(true)

      await act(async () => setVisibility('hidden'))
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(false)
    })
  })
})
