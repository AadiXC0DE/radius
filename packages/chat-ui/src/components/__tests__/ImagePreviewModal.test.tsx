// @vitest-environment jsdom

import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ImagePreviewModal } from '../ImagePreviewModal'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('ImagePreviewModal', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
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

  it('prevents right-click from selecting the fullscreen image without cancelling the context menu', async () => {
    await act(async () => {
      root.render(
        <ImagePreviewModal
          open
          src="data:image/png;base64,preview"
          alt="screenshot.png"
          onClose={vi.fn()}
        />,
      )
    })

    const image = document.body.querySelector<HTMLImageElement>('img[alt="screenshot.png"]')
    expect(image).not.toBeNull()
    expect(image?.className).toContain('select-none')

    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNode(document.body)
    selection?.removeAllRanges()
    selection?.addRange(range)
    expect(selection?.rangeCount).toBe(1)

    const rightMouseDown = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 2,
    })
    image?.dispatchEvent(rightMouseDown)

    expect(rightMouseDown.defaultPrevented).toBe(true)
    expect(window.getSelection()?.rangeCount).toBe(0)

    const contextMenu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
    })
    image?.dispatchEvent(contextMenu)

    expect(contextMenu.defaultPrevented).toBe(false)

    const ctrlClick = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
    })
    image?.dispatchEvent(ctrlClick)

    expect(ctrlClick.defaultPrevented).toBe(true)
  })
})
