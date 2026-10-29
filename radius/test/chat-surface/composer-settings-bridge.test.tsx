// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { invokeRadiusCoreBrowserShellPath, subscribeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'

afterEach(() => vi.unstubAllGlobals())

it('limits favorite reads, writes, and broadcasts to model favorites', async () => {
  const preferences = { unrelatedPreference: 'private', chatModelFavorites: { model: true } }
  let broadcast!: (value: typeof preferences) => void
  const unsubscribe = vi.fn()
  const update = vi.fn(async () => preferences)
  window.browserShell = {
    getSettingsPreferences: async () => preferences,
    updateSettingsPreferences: update,
    onSettingsPreferencesUpdated: callback => { broadcast = callback; return unsubscribe },
  } as unknown as Window['browserShell']
  expect(await invokeRadiusCoreBrowserShellPath('settings.getChatModelFavorites', [])).toEqual({ chatModelFavorites: { model: true } })
  await invokeRadiusCoreBrowserShellPath('settings.updateChatModelFavorite', [{ key: 'model', favorite: false, unrelatedPreference: 'overwrite' }])
  expect(update).toHaveBeenCalledExactlyOnceWith({ chatModelFavorites: { model: false } })
  await expect(invokeRadiusCoreBrowserShellPath('settings.updateChatModelFavorite', [{ key: 'model', favorite: 'yes' }])).rejects.toThrow('Invalid model favorite')
  expect(update).toHaveBeenCalledTimes(1)
  const emit = vi.fn()
  const release = subscribeRadiusCoreBrowserShellPath('settings.onChatModelFavoritesUpdated', [], emit)
  broadcast(preferences)
  expect(emit).toHaveBeenCalledExactlyOnceWith({ chatModelFavorites: { model: true } })
  release?.()
  expect(unsubscribe).toHaveBeenCalledOnce()
})
