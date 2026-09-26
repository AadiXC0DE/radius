import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts.ts'
import { RendererApplicationShortcutService } from '../../src/renderer/lib/shortcuts/renderer-application-shortcut-service.ts'
import { RendererBrowserShortcutRegistry } from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry.ts'

const standardProfile: BrowserShellProfileRecord = {
  allowChromeHistory: true,
  allowChromeSettings: true,
  allowChromeWebUI: true,
  avatar: '',
  createdAtMs: 0,
  id: 'profile-1',
  name: 'One',
  partition: 'persist:profile-1',
}

test('application shortcuts resolve current profile and appearance state outside React', async () => {
  const registry = new RendererBrowserShortcutRegistry()
  const opened: string[] = []
  const themes: string[] = []
  let profileListener: (() => void) | null = null
  let profileSnapshot = {
    currentProfile: standardProfile,
    profiles: [
      standardProfile,
      { ...standardProfile, id: 'profile-2', name: 'Two' },
    ],
    ready: true,
  }
  let appearanceSnapshot = {
    preference: 'light' as const,
    resolvedTheme: 'light' as const,
    revision: 1,
  }
  const service = new RendererApplicationShortcutService(
    registry,
    {
      getSnapshot: () => profileSnapshot,
      openProfileWindow: async (id) => { opened.push(id) },
      subscribe: (listener) => {
        profileListener = listener
        return () => { profileListener = null }
      },
    },
    {
      getSnapshot: () => appearanceSnapshot,
      setThemePreference: async (theme) => {
        themes.push(theme)
        appearanceSnapshot = {
          preference: theme,
          resolvedTheme: theme === 'system' ? 'light' : theme,
          revision: appearanceSnapshot.revision + 1,
        }
      },
      subscribe: () => () => {},
    },
    { reportFailure: () => {} },
  )

  service.start()
  registry.get('profiles.switch-2')?.()
  registry.get('theme.toggle')?.()
  await Promise.resolve()
  assert.deepEqual(opened, ['profile-2'])
  assert.deepEqual(themes, ['dark'])

  profileSnapshot = {
    ...profileSnapshot,
    currentProfile: { ...standardProfile, offTheRecord: true },
  }
  profileListener?.()
  assert.equal(registry.get('theme.toggle'), undefined)

  service.dispose()
  assert.equal(registry.get('profiles.switch-2'), undefined)
})
