import assert from 'node:assert/strict'
import { it as test } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { useComposerKeybindings } from '../../src/renderer/features/chat/runtime/use-composer-keybindings.ts'
import { getShortcut } from '../../src/shared/shortcuts/contracts.ts'

test('the composer survives a host timeout, preserves overrides, and accepts later keybindings', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const timeout = { success: false, errorCode: 'HOST_NOT_READY', error: 'Corona host did not become ready before the deadline' }
  let update: (value: unknown) => void = () => {}
  Object.assign(window, { browserShell: {
    getKeybindingsSnapshot: async () => timeout,
    onKeybindingsUpdated: (callback: typeof update) => { update = callback; return () => {} },
  } })
  let keybindings!: ReturnType<typeof useComposerKeybindings>
  function Composer() {
    keybindings = useComposerKeybindings()
    return <button>{keybindings.label('model-picker') ?? 'unbound'}</button>
  }
  const container = document.getElementById('root')!
  const root = createRoot(container)
  const publish = async (accelerator: string | null) => {
    await act(async () => update({ version: 1, platform: 'darwin', commands: [{
      ...getShortcut('chat.model-picker'), accelerator, display: accelerator,
      normalizedAccelerator: accelerator, normalizedAlternateAccelerators: [],
    }] }))
  }
  try {
    await act(async () => { root.render(<Composer />) })
    const defaultLabel = container.textContent
    assert.ok(defaultLabel && defaultLabel !== 'unbound')
    await act(async () => update(timeout))
    assert.equal(container.textContent, defaultLabel)
    await publish('F8')
    assert.equal(container.textContent, 'F8')
    const event = { key: 'F8', code: 'F8', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }
    assert.equal(keybindings.matches(event as KeyboardEvent, 'model-picker'), true)
    await act(async () => update(timeout))
    assert.equal(container.textContent, 'F8')
    await publish(null)
    assert.equal(container.textContent, 'unbound')
    assert.equal(keybindings.matches(event as KeyboardEvent, 'model-picker'), false)
    await publish('F9')
    assert.equal(container.textContent, 'F9')
  } finally {
    await act(async () => root.unmount())
    Object.assign(globalThis, previous)
    dom.window.close()
  }
})
