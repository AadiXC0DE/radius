const INTERNAL_URL_SCHEMES = new Set<string>([
  'radius:',
  'browser-shell:',
  'chat:',
  'inspector:',
  'about:',
  'view-source:',
  'chrome:',
  'devtools:',
  'data:',
  'file:',
])

export function isInternalTabUrl(url: string | undefined | null): boolean {
  if (!url) return true
  try {
    const parsed = new URL(url)
    return INTERNAL_URL_SCHEMES.has(parsed.protocol)
  } catch {
    return true
  }
}

function titleCaseRadiusSurface(surface: string): string {
  return surface
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function radiusInternalPageLabel(parsed: URL): string | undefined {
  if (parsed.protocol !== 'radius:') return undefined
  const surface = parsed.hostname || parsed.pathname.split('/').filter(Boolean)[0] || 'page'
  const surfaceLabel = (() => {
    switch (surface) {
      case 'chat':
        return 'Radius Chat conversation'
      case 'terminal':
        return 'Radius Terminal'
      case 'diffs':
        return 'Radius Diffs'
      case 'newtab':
        return 'Radius New Tab'
      default:
        return `Radius ${titleCaseRadiusSurface(surface)}`
    }
  })()
  const projectLabel = parsed.searchParams.get('projectLabel')?.trim()
  return projectLabel ? `${surfaceLabel} · ${projectLabel}` : surfaceLabel
}

export function hostnameOrUrl(url: string): string
export function hostnameOrUrl(url: string | undefined | null): string | undefined
export function hostnameOrUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return radiusInternalPageLabel(parsed) ?? (parsed.hostname || url)
  } catch {
    return url
  }
}

export function hostOrUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return radiusInternalPageLabel(parsed) ?? (parsed.host || url)
  } catch {
    return url
  }
}
