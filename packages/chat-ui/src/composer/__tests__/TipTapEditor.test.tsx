// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TipTapEditor } from '../TipTapEditor'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

const mockEditor = vi.hoisted(() => ({
  commands: {
    setContent: vi.fn(),
    setHardBreak: vi.fn(),
  },
  getHTML: vi.fn(() => '<p></p>'),
  getText: vi.fn(() => ''),
  options: {
    editorProps: {},
  },
  setEditable: vi.fn(),
  setOptions: vi.fn(),
  storage: {},
}))

const mockUseEditor = vi.hoisted(() => vi.fn(() => mockEditor))

vi.mock('@tiptap/react', () => ({
  EditorContent: () => null,
  useEditor: mockUseEditor,
}))

describe('TipTapEditor', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    mockUseEditor.mockClear()
    mockEditor.commands.setContent.mockClear()
    mockEditor.commands.setHardBreak.mockClear()
    mockEditor.getHTML.mockClear()
    mockEditor.getText.mockClear()
    mockEditor.setEditable.mockClear()
    mockEditor.setOptions.mockClear()
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.restoreAllMocks()
  })

  it('does not report the same editor instance ready again when the callback changes', async () => {
    const onChange = vi.fn()
    const firstReady = vi.fn()
    const secondReady = vi.fn()

    await act(async () => {
      root.render(
        <TipTapEditor
          value=""
          onChange={onChange}
          onEditorReady={firstReady}
        />,
      )
    })

    expect(firstReady).toHaveBeenCalledTimes(1)
    expect(secondReady).not.toHaveBeenCalled()

    await act(async () => {
      root.render(
        <TipTapEditor
          value=""
          onChange={onChange}
          onEditorReady={secondReady}
        />,
      )
    })

    expect(firstReady).toHaveBeenCalledTimes(1)
    expect(secondReady).not.toHaveBeenCalled()
  })
})
