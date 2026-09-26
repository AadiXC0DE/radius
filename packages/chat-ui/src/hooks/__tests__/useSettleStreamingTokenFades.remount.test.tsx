// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSettleStreamingTokenFades } from '../useSettleStreamingTokenFades'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Probe({ hasInitialText }: { hasInitialText: boolean }) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  useSettleStreamingTokenFades(containerRef, 0, hasInitialText)
  return <div ref={containerRef} data-token-container />
}

describe('restored streaming token fades', () => {
  let container: HTMLDivElement
  let root: Root
  let finishToken: ReturnType<typeof vi.fn>
  let finishOther: ReturnType<typeof vi.fn>
  let getAnimations: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    finishToken = vi.fn()
    finishOther = vi.fn()
    getAnimations = vi.fn(() => [
      { animationName: 'streaming-token-in', finish: finishToken },
      { animationName: 'shimmer-sweep', finish: finishOther },
    ])
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value: getAnimations })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('finishes restored token fades before paint and catches deferred markdown commits', async () => {
    await act(async () => root.render(<Probe hasInitialText />))
    expect(finishToken).toHaveBeenCalledTimes(1)
    expect(finishOther).not.toHaveBeenCalled()
    await act(async () => {
      container.querySelector('[data-token-container]')?.appendChild(document.createElement('span'))
    })
    expect(finishToken).toHaveBeenCalledTimes(2)
    expect(finishOther).not.toHaveBeenCalled()
  })

  it('disconnects after restoration so subsequent live tokens animate normally', async () => {
    await act(async () => root.render(<Probe hasInitialText />))
    await act(async () => vi.advanceTimersByTime(250))
    finishToken.mockClear()
    await act(async () => {
      container.querySelector('[data-token-container]')?.appendChild(document.createElement('span'))
    })
    expect(finishToken).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not suppress live text arriving after an empty initial mount', async () => {
    await act(async () => root.render(<Probe hasInitialText={false} />))
    await act(async () => root.render(<Probe hasInitialText />))
    expect(getAnimations).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cleans up the settle window when suspended again', async () => {
    await act(async () => root.render(<Probe hasInitialText />))
    const detachedContainer = container.querySelector('[data-token-container]')!
    await act(async () => root.render(null))
    finishToken.mockClear()
    await act(async () => detachedContainer.appendChild(document.createElement('span')))
    expect(finishToken).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
