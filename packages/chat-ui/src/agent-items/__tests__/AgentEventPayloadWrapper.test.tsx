// @vitest-environment jsdom

import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentEventPayloadWrapper } from '../AgentEventPayloadWrapper'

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
})
