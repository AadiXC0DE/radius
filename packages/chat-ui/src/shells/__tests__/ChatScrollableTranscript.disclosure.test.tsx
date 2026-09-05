// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatScrollableTranscript } from '../ChatScrollableTranscript'
import { TranscriptLayoutAnimationContext, type TranscriptLayoutAnimation } from '../../contexts/TranscriptLayoutAnimationContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('transcript disclosure scroll coordination', () => {
  let root: Root
  let container: HTMLDivElement
  let scroll: HTMLElement
  let contentHeight: number
  let begin: () => TranscriptLayoutAnimation
  let callbacks: Map<number, FrameRequestCallback>
  let nextFrame: number
  const tick = () => act(() => {
    const pending = [...callbacks.values()]
    callbacks.clear()
    pending.forEach((callback) => callback(performance.now()))
  })

  function Probe() {
    begin = React.useContext(TranscriptLayoutAnimationContext)!
    return <div>Tool group</div>
  }

  beforeEach(async () => {
    contentHeight = 1000
    callbacks = new Map()
    nextFrame = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callbacks.set(++nextFrame, callback)
      return nextFrame
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id))
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function () {
      return this.dataset.streamingStylePart === 'chat-scroll-container' ? 300 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function () {
      return this.dataset.streamingStylePart === 'chat-scroll-container' ? contentHeight : 0
    })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(<ChatScrollableTranscript
      isStreaming
      userMessageEntries={[{ key: 'user', turnIndex: 0, messageIndex: 0, text: 'Prompt' }]}
      agentRunEntries={[{ key: 'run', runId: 'run', turnIndex: 0, items: [{
        kind: 'assistant', key: 'assistant', runId: 'run', segmentId: 'text', text: 'Working', isFinal: false,
      }] }]}
      renderUserMessage={() => <div>Prompt</div>}
      renderAgentItem={() => <Probe />}
    />))
    scroll = container.querySelector<HTMLElement>('[data-streaming-style-part="chat-scroll-container"]')!
    scroll.scrollTop = 700
    scroll.dispatchEvent(new Event('scroll'))
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('follows height writes immediately and suspends the independent easing loop', () => {
    const animation = begin()
    contentHeight = 1200
    animation.update()
    expect(scroll.scrollTop).toBe(900)
    contentHeight = 1250
    tick()
    expect(scroll.scrollTop).toBe(900)
    animation.update()
    expect(scroll.scrollTop).toBe(950)
    animation.finish()
    tick()
    expect(scroll.scrollTop).toBe(950)
  })

  it('does not mistake closing scroll corrections for upward user input', () => {
    const animation = begin()
    contentHeight = 900
    animation.update()
    scroll.dispatchEvent(new Event('scroll'))
    expect(scroll.scrollTop).toBe(600)
    contentHeight = 1100
    animation.update()
    expect(scroll.scrollTop).toBe(800)
    animation.finish()
  })

  it('leaves the viewport alone when the user was already reading above the bottom', () => {
    scroll.scrollTop = 100
    scroll.dispatchEvent(new Event('scroll'))
    const animation = begin()
    contentHeight = 1400
    animation.update()
    expect(scroll.scrollTop).toBe(100)
    animation.finish()
  })

  it('yields to wheel-up during expansion and does not resume following on completion', () => {
    const animation = begin()
    contentHeight = 1100
    animation.update()
    scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }))
    scroll.scrollTop = 780
    scroll.dispatchEvent(new Event('scroll'))
    contentHeight = 1400
    animation.update()
    expect(scroll.scrollTop).toBe(780)
    animation.finish()
    tick()
    expect(scroll.scrollTop).toBe(780)
  })

  it('keeps the easing loop suspended until all simultaneous disclosures finish', () => {
    const first = begin()
    const second = begin()
    first.finish()
    contentHeight = 1400
    tick()
    expect(scroll.scrollTop).toBe(700)
    second.update()
    expect(scroll.scrollTop).toBe(1100)
    second.finish()
  })
})
