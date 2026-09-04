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
})
