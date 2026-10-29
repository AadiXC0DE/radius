// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatModelFavorites } from '../../src/renderer/features/chat/runtime/use-chat-model-favorites'
import { mergeModelFavorites } from '../../src/shared/chat/model-favorites'

afterEach(() => vi.unstubAllGlobals())
describe('host-owned model favorites', () => {
  it('synchronizes two surfaces and merges entry patches without lost additions or removals', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    let preferences = { chatModelFavorites: {} as Record<string, boolean> }
    const listeners = new Set<(value: typeof preferences) => void>()
    const update = vi.fn(async (patch: typeof preferences) => {
      preferences = { chatModelFavorites: mergeModelFavorites(preferences.chatModelFavorites, patch.chatModelFavorites) }
      listeners.forEach(listener => listener(preferences))
      return preferences
    })
    window.browserShell = {
      getSettingsPreferences: async () => preferences,
      onSettingsPreferencesUpdated: (listener: (value: typeof preferences) => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      updateSettingsPreferences: update,
    } as unknown as Window['browserShell']
    const controllers: ReturnType<typeof useChatModelFavorites>[] = []
    function Surface({ index }: { index: number }) { controllers[index] = useChatModelFavorites(); return null }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(<><Surface index={0} /><Surface index={1} /></>))
      expect(controllers.every(controller => controller.ready)).toBe(true)
      await act(async () => { await Promise.all([controllers[0].onChange('codex', true), controllers[1].onChange('claude', true)]) })
      expect(controllers.map(controller => controller.keys)).toEqual([['codex', 'claude'], ['codex', 'claude']])
      await act(async () => { await Promise.all([controllers[0].onChange('codex', false), controllers[1].onChange('cursor', true)]) })
      expect(controllers.map(controller => controller.keys)).toEqual([['claude', 'cursor'], ['claude', 'cursor']])
      expect(update.mock.calls[0][0]).toEqual({ chatModelFavorites: { codex: true } })
    } finally { await act(async () => root.unmount()) }
    expect(listeners.size).toBe(0)
  })
  it('does not let an old initial fetch overwrite a newer broadcast', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    let resolve!: (value: Record<string, unknown>) => void
    let broadcast!: (value: Record<string, unknown>) => void
    window.browserShell = {
      getSettingsPreferences: () => new Promise(done => { resolve = done }),
      onSettingsPreferencesUpdated: listener => { broadcast = listener; return () => {} },
    } as Window['browserShell']
    let controller!: ReturnType<typeof useChatModelFavorites>
    function Surface() { controller = useChatModelFavorites(); return null }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(<Surface />))
      await act(async () => broadcast({ chatModelFavorites: { new: true } }))
      await act(async () => resolve({ chatModelFavorites: { old: true } }))
      expect(controller.keys).toEqual(['new'])
    } finally { await act(async () => root.unmount()) }
  })
})
