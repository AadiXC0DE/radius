// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { SystemNoticeView } from '../SystemNoticeView'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('SystemNoticeView', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('renders reconnect progress with the streaming tool-row treatment', async () => {
    await act(async () => {
      root.render(
        <SystemNoticeView
          isStreaming
          item={{
            kind: 'system',
            key: 'reconnect-1',
            level: 'info',
            message: 'Reconnecting... 1/5',
            display: 'status',
            presentation: 'reconnecting',
          }}
        />,
      )
    })

    const status = container.querySelector<HTMLElement>(
      '[data-streaming-style-part="reconnecting-status"]',
    )
    const icon = container.querySelector<SVGElement>(
      '[data-streaming-style-part="reconnecting-status-icon"]',
    )
    const text = container.querySelector<HTMLElement>(
      '[data-streaming-style-part="reconnecting-status-text"]',
    )

    expect(status?.getAttribute('role')).toBe('status')
    expect(status?.className).toContain('text-sm')
    expect(status?.className).toContain('text-neutral-400')
    expect(icon?.classList.contains('lucide-wifi-off')).toBe(true)
    expect(text?.textContent).toBe('Reconnecting... 1/5')
    expect(text?.style.animation).toContain('shimmer-sweep')

    await act(async () => {
      root.render(
        <SystemNoticeView
          item={{
            kind: 'system',
            key: 'reconnect-1',
            level: 'info',
            message: 'Reconnecting... 1/5',
            display: 'status',
            presentation: 'reconnecting',
          }}
        />,
      )
    })

    expect(
      container.querySelector<HTMLElement>(
        '[data-streaming-style-part="reconnecting-status-text"]',
      )?.style.animation,
    ).toBe('')
  })
})
