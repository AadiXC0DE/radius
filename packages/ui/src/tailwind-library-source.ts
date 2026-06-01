import tailwindColors from 'tailwindcss/colors'

import type { LibraryEntry, LibrarySource } from './color-picker.types'

const TAILWIND_SOURCE_ID = 'tailwind'
const TAILWIND_SOURCE_LABEL = 'Tailwind'

type TailwindColorValue = string | Record<string, string>

function normalizeTailwindEntries(palette: Record<string, TailwindColorValue>): LibraryEntry[] {
  const entries: LibraryEntry[] = []
  const seen = new Set<string>()

  for (const [colorName, colorValue] of Object.entries(palette)) {
    if (typeof colorValue === 'string') {
      const label = `bg-${colorName}`
      const key = `${label}::${colorValue.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      entries.push({
        label,
        value: colorValue,
        color: colorValue,
      })
      continue
    }

    for (const [shade, shadeValue] of Object.entries(colorValue)) {
      const label = shade === 'DEFAULT' ? `bg-${colorName}` : `bg-${colorName}-${shade}`
      const key = `${label}::${shadeValue.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      entries.push({
        label,
        value: shadeValue,
        color: shadeValue,
      })
    }
  }

  return entries
}

export function createTailwindLibrarySource(): LibrarySource {
  return {
    id: TAILWIND_SOURCE_ID,
    label: TAILWIND_SOURCE_LABEL,
    entries: normalizeTailwindEntries(tailwindColors as Record<string, TailwindColorValue>),
  }
}
