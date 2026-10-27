// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { BrowserKeybindingsSnapshot } from '../../src/shared/shortcuts/contracts'
const store = vi.hoisted(() => ({ snapshot: null as BrowserKeybindingsSnapshot | null, listeners: new Set<() => void>() }))
vi.mock('@renderer/lib/shortcuts/keybindings-state', () => ({
  getKeybindingsSnapshot: () => store.snapshot,
  subscribeKeybindings: (notify: () => void) => { store.listeners.add(notify); return () => store.listeners.delete(notify) },
}))
import { useComposerKeybindings } from '../../src/renderer/features/chat/runtime/use-composer-keybindings'

it('applies live host remapping, visible labels, platform choice, and explicit unbinding', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let keys!: ReturnType<typeof useComposerKeybindings>
  function Surface() { keys = useComposerKeybindings(); return null }
  const root = createRoot(document.createElement('div'))
  const publish = async (accelerator: string | null, display: string | null) => act(async () => {
    store.snapshot = { version: 1, platform: 'win32', commands: [{ id: 'chat.model-picker', accelerator, display, normalizedAlternateAccelerators: [] }] } as unknown as BrowserKeybindingsSnapshot
    store.listeners.forEach(listener => listener())
  })
  try {
    await act(async () => root.render(<Surface />))
    await publish('F8', 'F8')
    expect(keys.isMac).toBe(false)
    expect(keys.label('model-picker')).toBe('F8')
    expect(keys.matches(new KeyboardEvent('keydown', { key: 'F8' }), 'model-picker')).toBe(true)
    expect(keys.matches(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true }), 'model-picker')).toBe(false)
    await publish(null, null)
    expect(keys.label('model-picker')).toBeNull()
    expect(keys.matches(new KeyboardEvent('keydown', { key: 'F8' }), 'model-picker')).toBe(false)
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals() }
})
