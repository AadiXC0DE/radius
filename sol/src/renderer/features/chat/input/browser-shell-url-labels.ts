const INTERNAL_URL_SCHEMES = new Set<string>([
  'sol:',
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

export function hostnameOrUrl(url: string): string
export function hostnameOrUrl(url: string | undefined | null): string | undefined
export function hostnameOrUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).hostname || url
  } catch {
    return url
  }
}

export function hostOrUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}
