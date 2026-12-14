import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererNativeBrowserShellModeStore } from '../../src/renderer/features/native-shell/native-browser-shell-mode.ts'
import { RendererSidebarPresentationStore } from '../../src/renderer/features/native-shell/renderer-sidebar-presentation-store.ts'
import { RendererWindowContextStore } from '../../src/renderer/features/native-shell/renderer-window-context-store.ts'
import { RendererWindowTrafficLightController } from '../../src/renderer/features/native-shell/renderer-window-traffic-light-controller.ts'
import { RendererTabLayoutPreferenceStore } from '../../src/renderer/features/tabs/state/renderer-tab-layout-preference-store.ts'

test('traffic-light controller serves React fallback and yields to AppKit', async () => {
  const context = new RendererWindowContextStore()
  const mode = new RendererNativeBrowserShellModeStore()
  const sidebar = new RendererSidebarPresentationStore()
  const tabLayout = new RendererTabLayoutPreferenceStore()
  tabLayout.resolve('sidebar')
  mode.configure({
    allowLegacyReactFallback: true,
    isStandaloneWindow: false,
    nativeShellPreference: 'react',
    platform: 'darwin',
  })
  const visibility: boolean[] = []
  let resize: (() => void) | undefined
  const controller = new RendererWindowTrafficLightController(
    {
      onResize: listener => {
        resize = listener
        return () => { resize = undefined }
      },
      setVisible: async (visible) => {
        visibility.push(visible)
        return true
      },
    },
    context,
    mode,
    sidebar,
    tabLayout,
  )
  assert.deepEqual(visibility, [true])

  sidebar.setCollapsed(true)
  assert.deepEqual(visibility, [true, false])

  tabLayout.resolve('sidebar', true)
  assert.deepEqual(visibility, [true, false, false])
  sidebar.setCollapsed(false)
  resize?.()
  assert.deepEqual(visibility, [true, false, false, true, true])

  mode.configure({
    isStandaloneWindow: false,
    nativeShellPreference: 'native',
    platform: 'darwin',
  })
  resize?.()
  assert.deepEqual(visibility, [true, false, false, true, true])

  mode.reportUnavailable('native shell unavailable')
  assert.deepEqual(visibility, [true, false, false, true, true, true])

  context.resolve({
    appId: 'app-1',
    mode: 'pwa',
    url: 'https://example.com/app',
  })
  assert.deepEqual(visibility, [true, false, false, true, true, true, false])

  controller.dispose()
})
