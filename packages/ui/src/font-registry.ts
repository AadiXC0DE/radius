export type FontCategory = 'sans-serif' | 'serif' | 'display' | 'handwriting' | 'monospace' | 'system'

export interface FontDefinition {
  name: string
  category: FontCategory
  source: 'google' | 'system'
  fallback: string
  weights?: string
}

export interface FontCategoryDefinition {
  value: FontCategory | 'all'
  label: string
  representativeFont?: string
}

export const FONT_CATEGORIES: FontCategoryDefinition[] = [
  { value: 'all', label: 'All fonts' },
  { value: 'sans-serif', label: 'Sans-serif', representativeFont: 'Inter' },
  { value: 'serif', label: 'Serif', representativeFont: 'Playfair Display' },
  { value: 'display', label: 'Display', representativeFont: 'Bebas Neue' },
  { value: 'handwriting', label: 'Handwriting', representativeFont: 'Dancing Script' },
  { value: 'monospace', label: 'Monospace', representativeFont: 'Fira Code' },
  { value: 'system', label: 'System', representativeFont: 'SF Pro' },
]

export const FONT_REGISTRY: FontDefinition[] = [
  { name: 'Inter', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,200,300,400,500,600,700,800,900' },
  { name: 'Roboto', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,300,400,500,700,900' },
  { name: 'Open Sans', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '300,400,500,600,700,800' },
  { name: 'Lato', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,300,400,700,900' },
  { name: 'Montserrat', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,200,300,400,500,600,700,800,900' },
  { name: 'Poppins', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,200,300,400,500,600,700,800,900' },
  { name: 'Source Sans 3', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '200,300,400,500,600,700,800,900' },
  { name: 'DM Sans', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,200,300,400,500,600,700,800,900' },
  { name: 'Work Sans', category: 'sans-serif', source: 'google', fallback: 'sans-serif', weights: '100,200,300,400,500,600,700,800,900' },
  { name: 'Playfair Display', category: 'serif', source: 'google', fallback: 'serif', weights: '400,500,600,700,800,900' },
  { name: 'Merriweather', category: 'serif', source: 'google', fallback: 'serif', weights: '300,400,700,900' },
  { name: 'Lora', category: 'serif', source: 'google', fallback: 'serif', weights: '400,500,600,700' },
  { name: 'Crimson Text', category: 'serif', source: 'google', fallback: 'serif', weights: '400,600,700' },
  { name: 'Bebas Neue', category: 'display', source: 'google', fallback: 'sans-serif', weights: '400' },
  { name: 'Oswald', category: 'display', source: 'google', fallback: 'sans-serif', weights: '200,300,400,500,600,700' },
  { name: 'Abril Fatface', category: 'display', source: 'google', fallback: 'serif', weights: '400' },
  { name: 'Anton', category: 'display', source: 'google', fallback: 'sans-serif', weights: '400' },
  { name: 'Dancing Script', category: 'handwriting', source: 'google', fallback: 'cursive', weights: '400,500,600,700' },
  { name: 'Caveat', category: 'handwriting', source: 'google', fallback: 'cursive', weights: '400,500,600,700' },
  { name: 'Permanent Marker', category: 'handwriting', source: 'google', fallback: 'cursive', weights: '400' },
  { name: 'Source Code Pro', category: 'monospace', source: 'google', fallback: 'monospace', weights: '200,300,400,500,600,700,800,900' },
  { name: 'Fira Code', category: 'monospace', source: 'google', fallback: 'monospace', weights: '300,400,500,600,700' },
  { name: 'JetBrains Mono', category: 'monospace', source: 'google', fallback: 'monospace', weights: '100,200,300,400,500,600,700,800' },
  { name: 'SF Pro', category: 'system', source: 'system', fallback: '-apple-system, BlinkMacSystemFont, sans-serif' },
  { name: 'Segoe UI', category: 'system', source: 'system', fallback: 'system-ui, sans-serif' },
  { name: 'Arial', category: 'system', source: 'system', fallback: 'sans-serif' },
  { name: 'Helvetica Neue', category: 'system', source: 'system', fallback: 'Helvetica, Arial, sans-serif' },
  { name: 'Georgia', category: 'system', source: 'system', fallback: 'serif' },
  { name: 'System UI', category: 'system', source: 'system', fallback: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif' },
]

export function getFontsByCategory(category: FontCategory | 'all'): FontDefinition[] {
  if (category === 'all') return FONT_REGISTRY
  return FONT_REGISTRY.filter((font) => font.category === category)
}

export function getAllFontNames(): string[] {
  return FONT_REGISTRY.map((font) => font.name)
}

export function getFontByName(name: string): FontDefinition | undefined {
  const normalizedName = name.toLowerCase()
  return FONT_REGISTRY.find((font) => font.name.toLowerCase() === normalizedName)
}

export function getFontFamilyCSS(font: FontDefinition): string {
  return `"${font.name}", ${font.fallback}`
}

export function getGoogleFontUrl(font: FontDefinition): string | null {
  if (font.source !== 'google') return null
  const weights = font.weights || '400,500,600,700'
  const encodedName = font.name.replace(/ /g, '+')
  return `https://fonts.googleapis.com/css2?family=${encodedName}:wght@${weights}&display=swap`
}
