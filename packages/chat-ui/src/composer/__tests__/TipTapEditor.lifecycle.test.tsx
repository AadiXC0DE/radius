// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Editor } from '@tiptap/react'
import { expect, it, vi } from 'vitest'
import { TipTapEditor } from '../TipTapEditor'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('publishes only mounted editors and releases ownership on unmount, remount and disposal', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const editorRef = { current: null as Editor | null }
  const release = vi.fn()
  const ready = vi.fn((editor: Editor) => {
    expect(editor.isDestroyed).toBe(false)
    expect(editor.view.dom.isConnected).toBe(true)
    return release
  })
  try {
    await act(async () => { root.render(<TipTapEditor value="draft survives" onChange={() => {}} editorRef={editorRef} onEditorReady={ready} />) })
    expect(ready).toHaveBeenCalledTimes(1)
    const editor = editorRef.current!
    await act(async () => { editor.unmount() })
    expect(release).toHaveBeenCalledTimes(1)
    expect(editorRef.current).toBeNull()
    const remount = document.createElement('div'); container.append(remount)
    await act(async () => { editor.mount(remount) })
    expect(ready).toHaveBeenCalledTimes(2)
    expect(editorRef.current).toBe(editor)
    expect(editor.getText()).toBe('draft survives')
    await act(async () => { root.unmount() })
    expect(release).toHaveBeenCalledTimes(2)
    expect(editorRef.current).toBeNull()
  } finally {
    if (editorRef.current) await act(async () => { root.unmount() })
    container.remove()
  }
})

it('preserves a new registration when its previous disposer remounts the editor', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const editorRef = { current: null as Editor | null }
  const secondRelease = vi.fn()
  let registrations = 0
  const ready = vi.fn((editor: Editor) => {
    registrations += 1
    if (registrations > 1) return secondRelease
    return () => {
      const remount = document.createElement('div')
      container.append(remount)
      editor.mount(remount)
    }
  })
  try {
    await act(async () => { root.render(<TipTapEditor value="draft" onChange={() => {}} editorRef={editorRef} onEditorReady={ready} />) })
    const editor = editorRef.current!
    await act(async () => { editor.unmount() })
    expect(ready).toHaveBeenCalledTimes(2)
    expect(editorRef.current).toBe(editor)
    expect(secondRelease).not.toHaveBeenCalled()
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
  }
  expect(secondRelease).toHaveBeenCalledTimes(1)
  expect(editorRef.current).toBeNull()
})

it('releases a ready callback that synchronously unmounts the editor', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const editorRef = { current: null as Editor | null }
  const release = vi.fn()
  try {
    await act(async () => {
      root.render(<TipTapEditor value="draft" onChange={() => {}} editorRef={editorRef} onEditorReady={(editor) => {
        editor.unmount()
        return release
      }} />)
    })
    expect(release).toHaveBeenCalledTimes(1)
    expect(editorRef.current).toBeNull()
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
  }
  expect(release).toHaveBeenCalledTimes(1)
})
