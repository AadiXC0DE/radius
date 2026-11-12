import { APP_ICON_OPTIONS, normalizeAppIconId } from '@shared/settings/app-icons'
import type { NativeSettingsTabLayoutOptionSnapshot } from '@shared/settings/types'

export function buildAppIconOptions(value: unknown, resolveAsset: (relativePath: string) => string): NativeSettingsTabLayoutOptionSnapshot[] {
  const selected = normalizeAppIconId(value)
  return APP_ICON_OPTIONS.map(option => ({
    ...option,
    imagePath: resolveAsset(`app-icons/${option.id}.png`),
    selected: selected === option.id,
    actionPayload: { type: 'update-preference', key: 'appIcon', value: option.id },
  }))
}
