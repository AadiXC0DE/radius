import { useCallback, useState } from 'react'

import { FONT_REGISTRY, getFontByName, type FontDefinition } from './font-registry'

const BUNDLED_FONTS = new Set(FONT_REGISTRY.filter((font) => font.source === 'google').map((font) => font.name))
const loadedFonts = new Set<string>([...BUNDLED_FONTS])
FONT_REGISTRY.filter((font) => font.source === 'system').forEach((font) => loadedFonts.add(font.name))

export function isFontLoaded(fontName: string): boolean {
  return loadedFonts.has(fontName)
}

export function useFontLoader() {
  const [loadedSet] = useState<Set<string>>(() => new Set(loadedFonts))

  const loadFont = useCallback(async (fontName: string): Promise<boolean> => {
    return Boolean(getFontByName(fontName))
  }, [])

  const loadFonts = useCallback(async (_fontNames: string[]): Promise<void> => {
    return Promise.resolve()
  }, [])

  const isLoaded = useCallback((fontName: string): boolean => loadedSet.has(fontName), [loadedSet])

  return {
    loadFont,
    loadFonts,
    isLoaded,
    loadedFonts: loadedSet,
  }
}

export function useVisibleFontLoader(_fonts: FontDefinition[]) {
  const { isLoaded } = useFontLoader()
  const registerElement = useCallback((_fontName: string, _element: HTMLElement | null) => {}, [])
  return { registerElement, isLoaded }
}

export async function preloadFonts(_fontNames: string[]): Promise<void> {
  return Promise.resolve()
}
