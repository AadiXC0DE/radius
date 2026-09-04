// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSettleStreamingTokenFades } from '../useSettleStreamingTokenFades'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

type FakeAnimation = { animationName: string; finish: ReturnType<typeof vi.fn> }

function Probe({ settledVersion, animations }: { settledVersion: number; animations: FakeAnimation[] }) {
  const ref = React.useRef<HTMLDivElement | null>(null)
  useSettleStreamingTokenFades(ref, settledVersion)
  return (
    <div
      ref={(element) => {
        ref.current = element
        if (element) {
          (element as unknown as { getAnimations: () => FakeAnimation[] }).getAnimations = () => animations
        }
      }}
    />
  )
}

describe('useSettleStreamingTokenFades', () => {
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

  it('finishes only streaming-token fades, and only after a settle', async () => {
    const tokenFade: FakeAnimation = { animationName: 'streaming-token-in', finish: vi.fn() }
    const otherAnimation: FakeAnimation = { animationName: 'agentItemFadeIn', finish: vi.fn() }
    const animations = [tokenFade, otherAnimation]

    await act(async () => root.render(<Probe settledVersion={0} animations={animations} />))
    expect(tokenFade.finish).not.toHaveBeenCalled()

    await act(async () => root.render(<Probe settledVersion={1} animations={animations} />))
    expect(tokenFade.finish).toHaveBeenCalledTimes(1)
    expect(otherAnimation.finish).not.toHaveBeenCalled()
  })

  it('also finishes fades for token spans the markdown renderer commits shortly after the settle', async () => {
    vi.useFakeTimers()
    try {
      const initialFade: FakeAnimation = { animationName: 'streaming-token-in', finish: vi.fn() }
      const animations = [initialFade]

      await act(async () => root.render(<Probe settledVersion={1} animations={animations} />))
      expect(initialFade.finish).toHaveBeenCalledTimes(1)

      // Streamdown commits the re-parsed block inside a transition, so the
      // backlog's spans land a moment after the drain state update.
      const deferredFade: FakeAnimation = { animationName: 'streaming-token-in', finish: vi.fn() }
      animations.push(deferredFade)
      const probe = container.firstElementChild as HTMLElement
      await act(async () => {
        probe.appendChild(document.createElement('span'))
        await Promise.resolve()
      })
      expect(deferredFade.finish).toHaveBeenCalledTimes(1)

      // Past the watch window, new spans are genuine live tokens and keep their fade.
      const liveFade: FakeAnimation = { animationName: 'streaming-token-in', finish: vi.fn() }
      animations.push(liveFade)
      await act(async () => {
        vi.advanceTimersByTime(300)
        probe.appendChild(document.createElement('span'))
        await Promise.resolve()
      })
      expect(liveFade.finish).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
