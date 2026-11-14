/** Bundled app icons. Asset filenames are selected only from this catalog. */
export const BUNDLED_APP_ICONS = [
  {
    "id": "default",
    "label": "Default"
  },
  {
    "id": "porcelain",
    "label": "Porcelain relief"
  },
  {
    "id": "lagoon",
    "label": "Lagoon enamel"
  },
  {
    "id": "sandstone",
    "label": "Carved sandstone"
  },
  {
    "id": "titanium",
    "label": "Brushed titanium"
  },
  {
    "id": "amber",
    "label": "Amber resin"
  },
  {
    "id": "midnight",
    "label": "Midnight ceramic"
  },
  {
    "id": "sculpture",
    "label": "Little sculpture"
  },
  {
    "id": "medallion",
    "label": "Brass medallion"
  },
  {
    "id": "powder",
    "label": "Powder blue relief"
  },
  {
    "id": "cobalt",
    "label": "Cobalt enamel"
  },
  {
    "id": "ink",
    "label": "Ink blue ceramic"
  },
  {
    "id": "glacier",
    "label": "Glacier inlay"
  },
  {
    "id": "blue-sculpture",
    "label": "Blue sculpture"
  },
  {
    "id": "blue-medallion",
    "label": "Blue medallion"
  }
] as const

// Keep retired IDs readable so older preferences never invalidate config.toml.
// Only the approved blue tiles appear in the picker.
export const APP_ICON_OPTIONS = BUNDLED_APP_ICONS.filter(
  option => ['powder', 'cobalt', 'ink', 'glacier'].includes(option.id),
)

export type AppIconId = typeof BUNDLED_APP_ICONS[number]['id']

export function isAppIconId(value: unknown): value is AppIconId {
  return typeof value === 'string' && BUNDLED_APP_ICONS.some(option => option.id === value)
}

export const DEFAULT_APP_ICON_ID: AppIconId = 'cobalt'

export function normalizeAppIconId(value: unknown): AppIconId {
  // Older installs persisted "default" before the blue icon picker existed.
  return isAppIconId(value) && value !== 'default' ? value : DEFAULT_APP_ICON_ID
}
