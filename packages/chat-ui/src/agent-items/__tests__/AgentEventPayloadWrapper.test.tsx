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
    // Each render gets a fresh identity: the wrapper never fades an item it has
    // already shown, so tests must not share one.
    const renderStreamingItem = (segmentId = `seg-${Math.random().toString(36).slice(2)}`) => {
      root.render(
        <AgentStreamingContext.Provider value={streamingContext}>
          <AgentEventPayloadWrapper item={{ kind: 'assistant', key: 'assistant-1', runId: 'run-1', segmentId }}>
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

    it('does not fade an item that has already been shown, even under a different run id', async () => {
      const streaming = { isStreaming: true } as React.ContextType<typeof AgentStreamingContext>
      const renderItem = (runId: string, key: string) => {
        root.render(
          <AgentStreamingContext.Provider value={streaming}>
            <AgentEventPayloadWrapper item={{ kind: 'assistant', key, runId, segmentId: 'msg_same_segment' }}>
              <p>Paragraph</p>
            </AgentEventPayloadWrapper>
          </AgentStreamingContext.Provider>,
        )
      }
      await act(async () => renderItem('claude-run-a', 'assistant-3'))
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(true)

      // The run is split or re-keyed: same segment remounts under a new run and key.
      await act(async () => root.unmount())
      root = createRoot(container)
      await act(async () => renderItem('claude-run-b', 'assistant-7'))
      expect(wrapper()?.classList.contains('agent-item-fade-in')).toBe(false)
    })

    it('still fades a genuinely new item after others were shown', async () => {
      const streaming = { isStreaming: true } as React.ContextType<typeof AgentStreamingContext>
      await act(async () => {
        root.render(
          <AgentStreamingContext.Provider value={streaming}>
            <AgentEventPayloadWrapper item={{ kind: 'tool', key: 'tool-9', runId: 'run-1', callId: `call-${Date.now()}` }}>
              <p>Ran a command</p>
            </AgentEventPayloadWrapper>
          </AgentStreamingContext.Provider>,
        )
      })
      expect(container.querySelector('[data-agent-event-kind="tool"]')?.classList.contains('agent-item-fade-in')).toBe(true)
    })
  })
})
