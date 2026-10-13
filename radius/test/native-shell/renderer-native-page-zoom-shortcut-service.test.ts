import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererBrowserShortcutRegistry } from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry.ts'
import { RendererNativePageZoomShortcutService } from '../../src/renderer/features/navigation/services/renderer-native-page-zoom-shortcut-service.ts'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'

test('native page zoom shortcuts resolve the latest active WebContents outside React', () => {
  const registry = new RendererBrowserShortcutRegistry()
  const calls: Array<{ command: string; id: number | null }> = []
  let activeTabId: number | null = 7
  const handles = new Map([[7, { id: 7 }], [9, { id: 9 }]])
  const source = {
    getSnapshot: () => ({
      activeTabId,
      getWebContentsById: (tabId: number | null | undefined) => (
        tabId === null || tabId === undefined ? null : handles.get(tabId) ?? null
      ),
    } as NativeBrowserShellTabsSourceSnapshot),
  }
  const service = new RendererNativePageZoomShortcutService(registry, {
    execute: (target, command) => {
      calls.push({ command, id: target?.id ?? null })
      return Boolean(target)
    },
  })

  service.update(source)
  registry.get('page.zoom-in')?.()
  activeTabId = 9
  registry.get('page.zoom-reset')?.()
  assert.deepEqual(calls, [
    { command: 'in', id: 7 },
    { command: 'reset', id: 9 },
  ])

  service.stop()
  assert.equal(registry.get('page.zoom-in'), undefined)
  assert.equal(registry.get('page.zoom-out'), undefined)
  assert.equal(registry.get('page.zoom-reset'), undefined)
})

test('stale native page zoom cleanup cannot remove a successor registration', () => {
  const registry = new RendererBrowserShortcutRegistry()
  const firstOwner = {}
  const secondOwner = {}
  const firstRelease = registry.register('page.zoom-in', firstOwner, () => {})
  const secondHandler = () => {}
  registry.register('page.zoom-in', secondOwner, secondHandler)

  firstRelease()
  assert.equal(registry.get('page.zoom-in'), secondHandler)
})
