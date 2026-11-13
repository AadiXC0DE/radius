import type { BrowserWindow } from 'electron'
import { parseSpaceIcon } from '@shared/profiles/spaces'
import type { SpaceRegistry } from './registry/space-registry'
import type { MacNativeSettingsBridge } from '../settings/native-settings-bridge'

/** Bind the picker to the clicked Space, even when another Space is active. */
export function openSpaceIconEditor(options: {
  window: Pick<BrowserWindow, 'isDestroyed' | 'getNativeWindowHandle'>
  spaceId: string
  registry: Pick<SpaceRegistry, 'get' | 'update'>
  bridge: Pick<MacNativeSettingsBridge, 'showSpaceIconEditor' | 'closeSpaceIconEditor'>
  saved: () => void
  reportError: (error: unknown) => void
}): boolean {
  const { window, spaceId, registry, bridge } = options
  const space = registry.get(spaceId)
  if (!space || window.isDestroyed()) return false
  return bridge.showSpaceIconEditor(window.getNativeWindowHandle(), space.icon ?? '', icon => {
    try {
      if (!registry.get(spaceId) || window.isDestroyed()) { bridge.closeSpaceIconEditor(); return }
      const parsed = parseSpaceIcon(icon)
      if (parsed === null) return
      registry.update(spaceId, { icon: parsed })
      options.saved()
    } catch (error) { options.reportError(error) }
  })
}
