import type { BrowserWindow } from 'electron'
import { defaultSpaceLook } from '@shared/profiles/space-look'
import type { SpaceRegistry } from './registry/space-registry'
import type { MacNativeSettingsBridge } from '../settings/native-settings-bridge'

/** The editor owns a clicked Space, independently of the active Space/settings route. */
export function openSpaceThemeEditor(options: {
  window: Pick<BrowserWindow, 'isDestroyed' | 'getNativeWindowHandle'>
  spaceId: string
  registry: Pick<SpaceRegistry, 'get' | 'previewLook' | 'update'>
  bridge: Pick<MacNativeSettingsBridge, 'showSpaceThemeEditor' | 'closeSpaceThemeEditor'>
  refresh: () => void
  saved: () => void
  reportError: (error: unknown) => void
}): boolean {
  const { window, spaceId, registry, bridge } = options
  const space = registry.get(spaceId)
  if (!space || window.isDestroyed()) return false
  return bridge.showSpaceThemeEditor(window.getNativeWindowHandle(), space.look ?? defaultSpaceLook(space.color), action => {
    try {
      if (action.type === 'preview' && action.look === null) {
        registry.previewLook(spaceId, null)
        options.refresh()
        return
      }
      if (!registry.get(spaceId) || window.isDestroyed()) { bridge.closeSpaceThemeEditor(); return }
      if (action.type === 'preview') registry.previewLook(spaceId, action.look)
      else if (action.look) {
        registry.update(spaceId, { look: action.look })
        registry.previewLook(spaceId, null)
        options.saved()
      }
      options.refresh()
    } catch (error) { options.reportError(error) }
  })
}
