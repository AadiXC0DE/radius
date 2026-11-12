import { DEFAULT_APP_ICON_ID, normalizeAppIconId, type AppIconId } from '@shared/settings/app-icons'

type IconImage = { isEmpty(): boolean }

/** Apply a bundled image only after it loads; a missing alternate falls back to Default. */
export function createAppIconController<Image extends IconImage>(adapter: {
  load: (id: AppIconId) => Image
  apply: (image: Image) => void
}) {
  let applied: AppIconId | undefined
  return (value: unknown): boolean => {
    const requested = normalizeAppIconId(value)
    if (requested === applied) return true
    let id = requested
    let image = adapter.load(id)
    if (image.isEmpty() && id !== DEFAULT_APP_ICON_ID) {
      id = DEFAULT_APP_ICON_ID
      image = adapter.load(id)
    }
    if (image.isEmpty()) return false
    adapter.apply(image)
    applied = id
    return id === requested
  }
}
