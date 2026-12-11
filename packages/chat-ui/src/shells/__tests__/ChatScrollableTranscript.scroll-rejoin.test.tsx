// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))

import type { AgentRunEntry } from '@inspector/chat-core'
import { ChatScrollableTranscript } from '../ChatScrollableTranscript'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('scroll follow rejoin threshold', () => {
  const CLIENT_HEIGHT = 400
  const INITIAL_SCROLL_HEIGHT = 4400
  const MAX_SCROLL_TOP = INITIAL_SCROLL_HEIGHT - CLIENT_HEIGHT

  let container: HTMLDivElement
  let root: Root
  let scrollHeight: number
  let rafCallbacks: Map<number, FrameRequestCallback>
  let nextRafId: number

  const users = Array.from({ length: 30 }, (_, index) => ({
    key: `user-${index}`,
    turnIndex: index,
    messageIndex: index,
    text: `Prompt ${index}`,
  }))

  const makeRuns = (tailText = 'Answer 29', isFinal = true): AgentRunEntry[] =>
    users.map(({ turnIndex }) => ({
      key: `run-${turnIndex}`,
      runId: `run-${turnIndex}`,
      turnIndex,
      items: [{
        kind: 'assistant',
        key: `answer-${turnIndex}`,
        runId: `run-${turnIndex}`,
        segmentId: `answer-${turnIndex}`,
        text: turnIndex === users.length - 1 ? tailText : `Answer ${turnIndex}`,
        isFinal: turnIndex === users.length - 1 ? isFinal : true,
      }],
    }))

  const renderUser = (entry: typeof users[number]) => <p>{entry.text}</p>
  const renderAgent = (item: AgentRunEntry['items'][number]) => <p>{'text' in item ? item.text : ''}</p>
  const virtualize = { overscanPx: 500 }

  function render(options: { isStreaming?: boolean; tailText?: string } = {}) {
    const { isStreaming = false, tailText = 'Answer 29' } = options
    root.render(
      <ChatScrollableTranscript
        userMessageEntries={users}
        agentRunEntries={makeRuns(tailText, !isStreaming)}
        renderUserMessage={renderUser}
        renderAgentItem={renderAgent}
        isStreaming={isStreaming}
        scrollToBottomOnMount
        virtualizeTurnGroups={virtualize}
        containOffscreenTurnGroups={false}
        suppressEmptyState
      />,
    )
  }

  function installClampedScrollTop(scroll: HTMLElement) {
    let currentTop = scroll.scrollTop
    const clamp = (value: number) => Math.max(0, Math.min(value, Math.max(0, scrollHeight - CLIENT_HEIGHT)))
    currentTop = clamp(currentTop)
    Object.defineProperty(scroll, 'scrollTop', {
      configurable: true,
      get: () => currentTop,
      set: (value: number) => {
        currentTop = clamp(Number(value))
      },
    })
  }

  function flushFrames(count = 1) {
    for (let i = 0; i < count; i++) {
      const pending = [...rafCallbacks.entries()]
      rafCallbacks.clear()
      for (const [, callback] of pending) {
        callback(performance.now())
      }
    }
  }

  beforeEach(() => {
    scrollHeight = INITIAL_SCROLL_HEIGHT
    rafCallbacks = new Map()
    nextRafId = 1

    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextRafId++
      rafCallbacks.set(id, callback)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafCallbacks.delete(id)
    })

    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(CLIENT_HEIGHT)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => scrollHeight)

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function mountAtBottom(isStreaming = false) {
    await act(async () => render({ isStreaming }))
    const scroll = container.querySelector<HTMLElement>('[data-streaming-style-part="chat-scroll-container"]')!
    installClampedScrollTop(scroll)
    await act(async () => {
      flushFrames(2)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP)
    return scroll
  }

  it('does not snap back to the bottom on a small downward scroll 30px above the bottom when idle', async () => {
    const scroll = await mountAtBottom(false)

    // Scroll up 30px (inside the old 50px threshold).
    await act(async () => {
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -30 }))
      scroll.scrollTop = MAX_SCROLL_TOP - 30
      scroll.dispatchEvent(new Event('scroll'))
      flushFrames(2)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 30)

    // A 1px downward scroll event (29px from bottom) must not rejoin follow mode or snap to bottom.
    await act(async () => {
      scroll.scrollTop = MAX_SCROLL_TOP - 29
      scroll.dispatchEvent(new Event('scroll'))
      flushFrames(3)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 29)
  })

  it('does not pull the viewport down during streaming when scrolled 30px above the bottom', async () => {
    const scroll = await mountAtBottom(true)

    await act(async () => {
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -30 }))
      scroll.scrollTop = MAX_SCROLL_TOP - 30
      scroll.dispatchEvent(new Event('scroll'))
    })

    // Even after a 1px downward scroll jitter and multiple easing frames, stay put.
    await act(async () => {
      scroll.scrollTop = MAX_SCROLL_TOP - 29
      scroll.dispatchEvent(new Event('scroll'))
      flushFrames(12)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 29)

    // New streaming output arrives; viewport must still stay where the user left it.
    scrollHeight = INITIAL_SCROLL_HEIGHT + 120
    await act(async () => {
      render({ isStreaming: true, tailText: 'Answer 29 with more streamed text' })
      flushFrames(12)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 29)
  })

  it('rejoins follow mode when scrolled back to the bottom and follows new output', async () => {
    const scroll = await mountAtBottom(true)

    // Disengage by scrolling up 30px.
    await act(async () => {
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -30 }))
      scroll.scrollTop = MAX_SCROLL_TOP - 30
      scroll.dispatchEvent(new Event('scroll'))
      flushFrames(2)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 30)

    // Scroll all the way back down to within 1px of the bottom.
    await act(async () => {
      scroll.scrollTop = MAX_SCROLL_TOP - 1
      scroll.dispatchEvent(new Event('scroll'))
      flushFrames(4)
    })
    expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP)

    // Subsequent streaming growth is followed to the new bottom.
    const nextScrollHeight = INITIAL_SCROLL_HEIGHT + 200
    scrollHeight = nextScrollHeight
    await act(async () => {
      render({ isStreaming: true, tailText: 'Answer 29 continued' })
      flushFrames(40)
    })
    expect(scroll.scrollTop).toBeCloseTo(nextScrollHeight - CLIENT_HEIGHT, 0)
  })

  describe('visual-bottom zone (composer floats over the transcript)', () => {
    // Mirrors the measured fullscreen layout: 148px of bottom padding, of which
    // the floating composer covers 107px, so the last line still sits fully
    // above the composer anywhere within 41px of the scroll end.
    const ZONE_PX = 41

    function applyFloatingComposerLayout(scroll: HTMLElement) {
      scroll.style.paddingBottom = '148px'
      scroll.style.setProperty('--chat-transcript-bottom-occlusion', '107px')
    }

    async function detachBy(scroll: HTMLElement, px: number) {
      await act(async () => {
        scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -px }))
        scroll.scrollTop = scroll.scrollTop - px
        scroll.dispatchEvent(new Event('scroll'))
        flushFrames(2)
      })
    }

    async function scrollDownTo(scroll: HTMLElement, top: number, steps = 1) {
      const start = scroll.scrollTop
      for (let step = 1; step <= steps; step++) {
        await act(async () => {
          scroll.scrollTop = start + ((top - start) * step) / steps
          scroll.dispatchEvent(new Event('scroll'))
        })
      }
    }

    it('keeps a 1px jitter inside the zone from re-arming follow mode', async () => {
      const scroll = await mountAtBottom(true)
      applyFloatingComposerLayout(scroll)
      await detachBy(scroll, 30)

      await scrollDownTo(scroll, MAX_SCROLL_TOP - 29)
      scrollHeight = INITIAL_SCROLL_HEIGHT + 120
      await act(async () => {
        render({ isStreaming: true, tailText: 'Answer 29 with more streamed text' })
        flushFrames(12)
      })
      expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 29)
    })

    it('rejoins when a deliberate scroll down stops 20px short of the end during streaming', async () => {
      const scroll = await mountAtBottom(true)
      applyFloatingComposerLayout(scroll)
      await detachBy(scroll, 300)

      // Scroll back down in a few steps and stop 20px short: the last line is
      // already above the composer, so this reads as "at the bottom".
      await scrollDownTo(scroll, MAX_SCROLL_TOP - 20, 4)
      // Re-arming never writes scrollTop under the user's gesture.
      expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 20)

      // The follow loop glides the remaining 20px, then tracks new output.
      await act(async () => {
        flushFrames(40)
      })
      expect(scroll.scrollTop).toBeCloseTo(MAX_SCROLL_TOP, 0)

      const nextScrollHeight = INITIAL_SCROLL_HEIGHT + 200
      scrollHeight = nextScrollHeight
      await act(async () => {
        render({ isStreaming: true, tailText: 'Answer 29 continued' })
        flushFrames(40)
      })
      expect(scroll.scrollTop).toBeCloseTo(nextScrollHeight - CLIENT_HEIGHT, 0)
    })

    it('never snaps an idle transcript when a slow scroll drifts into the zone', async () => {
      const scroll = await mountAtBottom(false)
      applyFloatingComposerLayout(scroll)
      await detachBy(scroll, 60)

      // A slow trackpad drift: 1px per event, ending 10px short of the end.
      const start = scroll.scrollTop
      for (let top = start + 1; top <= MAX_SCROLL_TOP - 10; top++) {
        await act(async () => {
          scroll.scrollTop = top
          scroll.dispatchEvent(new Event('scroll'))
        })
        expect(scroll.scrollTop).toBe(top)
      }

      // A later layout pass (new turn chrome, a re-render) must not pull the
      // parked reader down either.
      await act(async () => {
        render({ isStreaming: false, tailText: 'Answer 29 settled' })
        flushFrames(12)
      })
      expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - 10)
    })

    it('does not rejoin outside the zone, even after scrolling down', async () => {
      const scroll = await mountAtBottom(true)
      applyFloatingComposerLayout(scroll)
      await detachBy(scroll, 300)

      await scrollDownTo(scroll, MAX_SCROLL_TOP - (ZONE_PX + 10), 4)
      scrollHeight = INITIAL_SCROLL_HEIGHT + 120
      await act(async () => {
        render({ isStreaming: true, tailText: 'Answer 29 with more streamed text' })
        flushFrames(12)
      })
      expect(scroll.scrollTop).toBe(MAX_SCROLL_TOP - (ZONE_PX + 10))
    })

    it('never lets the followed tail trail the scroll end by more than the zone', async () => {
      const scroll = await mountAtBottom(true)
      applyFloatingComposerLayout(scroll)

      // A large chunk lays out between two frames of the streaming follow
      // loop (no re-render of the transcript tail in between).
      await act(async () => {
        flushFrames(2)
      })
      scrollHeight = INITIAL_SCROLL_HEIGHT + 600
      await act(async () => {
        flushFrames(1)
      })
      const target = scrollHeight - CLIENT_HEIGHT
      expect(target - scroll.scrollTop).toBeLessThanOrEqual(ZONE_PX)

      await act(async () => {
        flushFrames(40)
      })
      expect(scroll.scrollTop).toBeCloseTo(target, 0)
    })
  })
})
