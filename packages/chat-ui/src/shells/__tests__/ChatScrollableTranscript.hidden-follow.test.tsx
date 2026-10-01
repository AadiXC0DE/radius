// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))

import type { AgentRunEntry } from '@inspector/chat-core'
import { ChatScrollableTranscript } from '../ChatScrollableTranscript'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// A hidden document runs no animation frames. Chromium presents the hidden
// renderer's next painted frame the instant a tab returns, so the transcript
// must already be pinned to the bottom in the hidden DOM; a rAF-deferred scroll
// would land one frame after the answer is on screen, as a visible jump.
describe('bottom-follow while the document is hidden', () => {
  let container: HTMLDivElement
  let root: Root
  let rafQueue: FrameRequestCallback[]
  let visibility: DocumentVisibilityState
  const users = [{ key: 'user-0', turnIndex: 0, messageIndex: 0, text: 'Prompt' }]
  const run = (text: string, extra?: string): AgentRunEntry[] => [{
    key: 'run-0', runId: 'run-0', turnIndex: 0,
    items: [
      { kind: 'assistant', key: 'answer-0', runId: 'run-0', segmentId: 'answer-0', text, isFinal: true },
      ...(extra ? [{ kind: 'assistant' as const, key: 'answer-1', runId: 'run-0', segmentId: 'answer-1', text: extra, isFinal: true }] : []),
    ],
  }]
  const renderUser = (entry: typeof users[number]) => <p>{entry.text}</p>
  const renderAgent = (item: AgentRunEntry['items'][number]) => <p>{'text' in item ? item.text : ''}</p>

  function render(text: string, extra?: string) {
    root.render(
      <ChatScrollableTranscript
        userMessageEntries={users}
        agentRunEntries={run(text, extra)}
        renderUserMessage={renderUser}
        renderAgentItem={renderAgent}
        scrollToBottomOnMount
        suppressEmptyState
      />,
    )
  }

  beforeEach(() => {
    rafQueue = []
    visibility = 'visible'
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { rafQueue.push(callback); return rafQueue.length })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(10_000)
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

  async function mountFollowing() {
    await act(async () => render('First line'))
    const scroll = container.querySelector<HTMLElement>('[data-streaming-style-part="chat-scroll-container"]')!
    expect(scroll.scrollTop).toBe(Number.MAX_SAFE_INTEGER)
    // Simulate the offset the transcript is left at when content grows without
    // any frame having run the follow write.
    scroll.scrollTop = 1000
    rafQueue = []
    return scroll
  }

  it('pins the bottom in the same task as a hidden DOM change, without waiting for a frame', async () => {
    const scroll = await mountFollowing()
    visibility = 'hidden'
    // Text growth is a characterData mutation: the visible path leaves it to the
    // streaming rAF loop, the hidden path must pin it itself.
    await act(async () => render('First line\n\nA second paragraph that arrived while hidden'))
    expect(scroll.scrollTop).toBe(Number.MAX_SAFE_INTEGER)
    scroll.scrollTop = 1000
    // A structural addition while hidden pins synchronously as well.
    await act(async () => render('First line\n\nA second paragraph that arrived while hidden', 'And a new item'))
    expect(scroll.scrollTop).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('keeps the visible path frame-aligned (a structural addition scrolls with the animation frame)', async () => {
    const scroll = await mountFollowing()
    await act(async () => render('First line', 'A second item that arrived while visible'))
    expect(scroll.scrollTop).toBe(1000)
    await act(async () => {
      const pending = rafQueue.splice(0)
      pending.forEach((cb) => cb(0))
    })
    expect(scroll.scrollTop).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('re-pins on visibilitychange when still following', async () => {
    const scroll = await mountFollowing()
    visibility = 'visible'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(scroll.scrollTop).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('does not pin when the reader has scrolled away', async () => {
    const scroll = await mountFollowing()
    await act(async () => {
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
      scroll.scrollTop = 500
      scroll.dispatchEvent(new Event('scroll'))
    })
    visibility = 'hidden'
    await act(async () => render('First line\n\nMore text while hidden'))
    expect(scroll.scrollTop).toBe(500)
  })
})
