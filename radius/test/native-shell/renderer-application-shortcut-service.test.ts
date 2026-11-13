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
  const dispatched: string[] = []
  const failures: string[] = []
  let dispatchError: Error | null = null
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
    {
      runBrowserShortcut: async id => {
        if (dispatchError) throw dispatchError
        dispatched.push(id)
      },
      reportFailure: operation => { failures.push(operation) },
    },
  )

  service.start()
  const spaceCommands = [
    ...Array.from({ length: 9 }, (_, index) => `profiles.switch-${index + 1}` as const),
    'spaces.previous', 'spaces.next',
  ] as const
  for (const id of spaceCommands) {
    assert.ok(registry.get(id), id)
    registry.get(id)!()
  }
  registry.get('theme.toggle')?.()
  await Promise.resolve()
  assert.deepEqual(dispatched, spaceCommands, 'Space commands forward to main even when the Profile list has fewer entries')
  assert.deepEqual(themes, ['dark'])

  profileSnapshot = {
    ...profileSnapshot,
    currentProfile: { ...standardProfile, offTheRecord: true },
  }
  profileListener?.()
  assert.equal(registry.get('theme.toggle'), undefined)

  dispatchError = new Error('Switch failed')
  registry.get('profiles.switch-1')!()
  await Promise.resolve()
  assert.deepEqual(failures, ['profiles.switch-1'])
  assert.deepEqual(dispatched, spaceCommands, 'Failed switching must not open a new window')

  service.dispose()
  for (const id of spaceCommands) assert.equal(registry.get(id), undefined)
})
