// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { MarkdownMessage } from '../MarkdownMessage'
import { MarkdownImage } from '../MarkdownImage'
import { createAssistantMarkdownComponents } from '../assistantMarkdownComponents'
import { ToolHostProvider, type ToolHostContextValue } from '../../tools/ToolHostContext'

vi.mock('@inspector/ui', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function host(resolveMarkdownImageSrc: ToolHostContextValue['resolveMarkdownImageSrc']): ToolHostContextValue {
  return { isGlobalStreaming: false, pendingMcpToolCalls: [], approvalMode: 'run_everything', resolveMarkdownImageSrc }
}

describe('markdown image previews', () => {
  it.each([
    [1200, 630, 300],
    [600, 1200, 150],
    [80, 60, 80],
  ])('fits the rounded frame to the actual %sx%s bitmap', async (width, height, previewWidth) => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const onLoad = vi.fn()
    try {
      await act(async () => root.render(<MarkdownImage src="/image.png" alt="Preview" onLoad={onLoad} />))
      const image = container.querySelector('img')!
      Object.defineProperties(image, {
        naturalWidth: { value: width },
        naturalHeight: { value: height },
      })
      await act(async () => image.dispatchEvent(new Event('load')))
      const frame = container.querySelector('button')!
      expect(Number.parseFloat(frame.style.aspectRatio)).toBe(width / height)
      expect(frame.style.width).toBe(`${previewWidth}px`)
      expect(frame.className).toContain('max-w-full')
      expect(image.className).toContain('block h-auto w-full rounded-[8px]')
      expect(image.className).not.toContain('object-contain')
      expect(onLoad).toHaveBeenCalledOnce()

      await act(async () => root.render(<MarkdownImage src="/next.png" alt="Next" />))
      expect(Number.parseFloat(frame.style.aspectRatio)).toBe(16 / 9)
      expect(frame.style.width).toBe('300px')
    } finally {
      await act(async () => root.unmount())
    }
  })

  it.each(['escape', 'close button', 'backdrop'])('enlarges resolved images on click and dismisses with %s', async (dismissal) => {
    vi.useFakeTimers()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const onClick = vi.fn()
    try {
      await act(async () => root.render(
        <ToolHostProvider value={host(async () => 'radius-file-preview://preview/image.png')}>
          <div onClick={onClick}>
            <MarkdownMessage text="![Social card](file:///repo/image.png)" />
          </div>
        </ToolHostProvider>,
      ))
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Enlarge Social card"]')
      expect(trigger?.disabled).toBe(false)
      expect(trigger?.type).toBe('button')
      expect(trigger?.getAttribute('aria-haspopup')).toBe('dialog')
      expect(trigger?.className).toContain('cursor-zoom-in')
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      await act(async () => trigger?.click())
      expect(onClick).not.toHaveBeenCalled()
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
      expect(dialog?.querySelector('img')?.getAttribute('src')).toBe('radius-file-preview://preview/image.png')
      expect(dialog?.querySelector('img')?.className).toContain('max-h-[85vh]')
      expect(dialog?.querySelector('button[aria-label="Download image"]')).not.toBeNull()
      await act(async () => {
        if (dismissal === 'escape') {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        } else if (dismissal === 'close button') {
          dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close preview"]')?.click()
        } else {
          (dialog?.firstElementChild as HTMLElement)?.click()
        }
      })
      await act(async () => vi.advanceTimersByTime(200))
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(container.querySelector('img')).not.toBeNull()
    } finally {
      await act(async () => root.unmount())
      container.remove()
      vi.useRealTimers()
    }
  })

  it.each([
    [false, false], [true, false], [false, true], [true, true],
  ])('resolves local images through markdown (streaming=%s, assistant=%s)', async (isStreaming, assistant) => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const resolver = vi.fn(async () => 'radius-file-preview://preview/image.png')
    try {
      await act(async () => {
        root.render(
          <ToolHostProvider value={host(resolver)}>
            <MarkdownMessage
              text="![Preview](file:///repo/image.png)"
              isStreaming={isStreaming}
              components={assistant ? createAssistantMarkdownComponents() : undefined}
            />
          </ToolHostProvider>,
        )
      })
      expect(resolver).toHaveBeenCalledWith('file:///repo/image.png')
      expect(container.querySelector('img')?.getAttribute('src')).toBe('radius-file-preview://preview/image.png')
      expect(container.querySelector('img')?.alt).toBe('Preview')
      expect(container.querySelector('img')?.hasAttribute('node')).toBe(false)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it.each(['https://example.com/image.png', 'data:image/png;base64,abc', 'blob:https://example.com/image'])('preserves browser-loadable images without a host resolver: %s', async (src) => {
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<MarkdownImage src={src} alt="Preview" />))
      expect(container.querySelector('img')?.getAttribute('src')).toBe(src)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('does not replace a newer image with a stale preview result', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    let finishFirst: (url: string) => void = () => {}
    const resolver = vi.fn((source: string) => source === '/first.png'
      ? new Promise<string>((resolve) => { finishFirst = resolve })
      : Promise.resolve('radius-file-preview://second/image.png'))
    const render = (src: string) => root.render(
      <ToolHostProvider value={host(resolver)}><MarkdownImage src={src} alt="Preview" /></ToolHostProvider>,
    )
    try {
      await act(async () => render('/first.png'))
      expect(container.querySelector('img')?.hasAttribute('src')).toBe(false)
      expect(container.querySelector('button')?.disabled).toBe(true)
      await act(async () => render('/second.png'))
      await act(async () => finishFirst('radius-file-preview://first/image.png'))
      expect(container.querySelector('img')?.getAttribute('src')).toBe('radius-file-preview://second/image.png')
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('handles failed resolution without loading the raw local path', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(
        <ToolHostProvider value={host(async () => { throw new Error('Not found') })}>
          <MarkdownImage src="/missing.png" alt="Missing preview" />
        </ToolHostProvider>,
      ))
      expect(container.querySelector('img')?.hasAttribute('src')).toBe(false)
      expect(container.querySelector('button')?.disabled).toBe(true)
      expect(container.querySelector('img')?.alt).toBe('Missing preview')
    } finally {
      await act(async () => root.unmount())
    }
  })
})
