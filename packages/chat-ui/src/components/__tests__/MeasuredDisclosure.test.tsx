// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MeasuredDisclosure } from '../MeasuredDisclosure'
import { TranscriptLayoutAnimationContext } from '../../contexts/TranscriptLayoutAnimationContext'

const motion = vi.hoisted(() => ({
  reduced: false,
  jobs: [] as { onUpdate: (value: number) => void; onComplete: () => void; stop: ReturnType<typeof vi.fn> }[],
}))
vi.mock('framer-motion', () => ({
  useReducedMotion: () => motion.reduced,
  animate: (_from: number, _to: number, options: { onUpdate: (value: number) => void; onComplete: () => void }) => {
    const job = { ...options, stop: vi.fn() }
    motion.jobs.push(job)
    return job
  },
}))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('MeasuredDisclosure', () => {
  let container: HTMLDivElement
  let root: Root
  let naturalHeight: number
  let resize: () => void
  let resizeFrame: FrameRequestCallback | undefined
  const begin = vi.fn()
  const finish = vi.fn()
  const frameHeights: number[] = []
  const wrapper = () => container.querySelector<HTMLElement>('[data-streaming-style-part="measured-disclosure"]')
  const render = (open: boolean) => act(() => root.render(
    <TranscriptLayoutAnimationContext.Provider value={begin}>
      <MeasuredDisclosure open={open}><button>Tool details</button></MeasuredDisclosure>
    </TranscriptLayoutAnimationContext.Provider>,
  ))
  const frame = (progress: number) => act(() => {
    const job = motion.jobs.at(-1)!
    job.onUpdate(progress)
    if (progress === 1) job.onComplete()
  })

  beforeEach(() => {
    motion.jobs.length = 0
    motion.reduced = false
    frameHeights.length = 0
    naturalHeight = 240
    resize = () => {}
    resizeFrame = undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      resizeFrame = callback
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    begin.mockReset().mockImplementation(() => ({
      update: () => frameHeights.push(Number.parseFloat(wrapper()!.style.height)),
      finish,
    }))
    finish.mockClear()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback }
      observe() {}
      disconnect() {}
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const height = this.style.display === 'flow-root' || this.style.height === 'auto'
        ? naturalHeight : Number.parseFloat(this.style.height) || 0
      return { height, width: 600, top: 0, bottom: height, left: 0, right: 600, x: 0, y: 0, toJSON() {} }
    })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('mounts at zero and writes each measured height before notifying the transcript', () => {
    render(false)
    expect(container.textContent).toBe('')
    render(true)
    expect(wrapper()?.style.height).toBe('0px')
    frame(0.5)
    expect(frameHeights).toEqual([120])
    frame(1)
    expect(wrapper()?.style.height).toBe('240px')
    expect(finish).toHaveBeenCalledTimes(1)
  })

  it('retargets incoming content from the currently painted height', () => {
    render(false)
    render(true)
    frame(0.5)
    const old = motion.jobs.at(-1)!
    naturalHeight = 400
    act(() => resize())
    expect(old.stop).not.toHaveBeenCalled()
    act(() => resizeFrame?.(performance.now()))
    expect(old.stop).toHaveBeenCalled()
    expect(wrapper()?.style.height).toBe('120px')
    frame(0.5)
    expect(wrapper()?.style.height).toBe('260px')
    frame(1)
    expect(wrapper()?.style.height).toBe('400px')
    expect(begin).toHaveBeenCalledTimes(1)
  })

  it('does not replay an entrance when mounted already open', () => {
    render(true)
    expect(motion.jobs).toHaveLength(0)
    expect(wrapper()?.style.height).toBe('240px')
    expect(wrapper()?.style.opacity).toBe('1')
  })

  it('keeps closing content inert until the animation finishes, then unmounts it', () => {
    render(false)
    render(true)
    frame(1)
    render(false)
    expect(container.textContent).toBe('Tool details')
    expect(wrapper()?.getAttribute('aria-hidden')).toBe('true')
    expect(wrapper()?.hasAttribute('inert')).toBe(true)
    frame(0.5)
    expect(wrapper()?.style.height).toBe('120px')
    frame(1)
    expect(wrapper()).toBeNull()
  })

  it('reverses a closing animation from its intermediate height', () => {
    render(false)
    render(true)
    frame(1)
    render(false)
    frame(0.5)
    const closing = motion.jobs.at(-1)!
    render(true)
    expect(closing.stop).toHaveBeenCalled()
    frame(0.5)
    expect(wrapper()?.style.height).toBe('180px')
    frame(1)
    expect(wrapper()?.hasAttribute('inert')).toBe(false)
  })

  it('applies the final height and scroll atomically for reduced motion', () => {
    motion.reduced = true
    render(false)
    render(true)
    expect(motion.jobs).toHaveLength(0)
    expect(frameHeights).toEqual([240])
    expect(wrapper()?.style.opacity).toBe('1')
    render(false)
    expect(wrapper()).toBeNull()
  })
})
