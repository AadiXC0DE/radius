// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useStreamingDrain } from '../useStreamingDrain'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

function StreamingDrainProbe({
  text,
  isFinal,
}: {
  text: string
  isFinal: boolean
}) {
  const { displayText, settledVersion } = useStreamingDrain({
    text,
    isFinal,
    segmentKey: 'test-segment',
  })
  return <div data-settled-version={settledVersion}>{displayText}</div>
}

describe('useStreamingDrain', () => {
  let container: HTMLDivElement
  let root: Root
  let requestAnimationFrameSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    requestAnimationFrameSpy = vi.fn(() => 1)
    window.requestAnimationFrame = requestAnimationFrameSpy as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = vi.fn() as typeof window.cancelAnimationFrame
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
  })

  it('does not schedule a drain frame for already-complete historical text', async () => {
    await act(async () => {
      root.render(
        <StreamingDrainProbe
          text="Already rendered historical assistant text."
          isFinal
        />,
      )
    })

    expect(container.textContent).toBe('Already rendered historical assistant text.')
    expect(requestAnimationFrameSpy).not.toHaveBeenCalled()
  })

  it('keeps the drain armed for live streaming text', async () => {
    await act(async () => {
      root.render(
        <StreamingDrainProbe
          text="Live stream text"
          isFinal={false}
        />,
      )
    })

    expect(container.textContent).toBe('Live stream text')
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1)
  })

  it('settles text that arrived while the document was hidden instead of replaying it', async () => {
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }

    await act(async () => {
      root.render(<StreamingDrainProbe text="Calls one and two" isFinal={false} />)
    })
    expect(container.textContent).toBe('Calls one and two')

    // Tab hidden: no animation frames run, but the source keeps growing and
    // the model finishes the paragraph.
    await act(async () => setVisibility('hidden'))
    await act(async () => {
      root.render(
        <StreamingDrainProbe
          text="Calls one and two are complete, each as its own foreground Bash invocation."
          isFinal
        />,
      )
    })
    expect(container.textContent).toBe('Calls one and two')
    expect(container.firstElementChild?.getAttribute('data-settled-version')).toBe('0')

    // Tab shown again: a finished paragraph is settled content, show it at once
    // and tell consumers so they can skip the per-token fade for it.
    await act(async () => setVisibility('visible'))
    expect(container.textContent).toBe(
      'Calls one and two are complete, each as its own foreground Bash invocation.',
    )
    expect(container.firstElementChild?.getAttribute('data-settled-version')).toBe('1')

    // Becoming visible with nothing pending is a no-op.
    await act(async () => setVisibility('visible'))
    expect(container.firstElementChild?.getAttribute('data-settled-version')).toBe('1')
  })

  it('keeps a short tail buffered for a segment that is still streaming on return', async () => {
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const head = 'Sailors wanted something else entirely. '
    const backlog = 'x'.repeat(400)

    await act(async () => {
      root.render(<StreamingDrainProbe text={head} isFinal={false} />)
    })
    await act(async () => setVisibility('hidden'))
    await act(async () => {
      root.render(<StreamingDrainProbe text={head + backlog} isFinal={false} />)
    })
    expect(container.textContent).toBe(head)

    // On return most of the backlog appears at once, but the last 120 chars
    // stay buffered so the typewriter hands off into the live stream without
    // a visible stop at the next inter-burst gap. The drain keeps its frame armed.
    await act(async () => setVisibility('visible'))
    expect(container.textContent).toHaveLength(head.length + backlog.length - 120)
    expect(container.textContent!.startsWith(head)).toBe(true)
    expect(container.firstElementChild?.getAttribute('data-settled-version')).toBe('1')
    expect(requestAnimationFrameSpy).toHaveBeenCalled()

    // A backlog shorter than the tail is left to the normal drain: no snap.
    await act(async () => {
      root.render(<StreamingDrainProbe text={head} isFinal={false} />)
    })
  })
})
