/**
 * URL canonicalisation — port of Dia's `URLRewritingUtilities`.
 *
 * Strips tracking params (utm_*, fbclid, gclid, …), normalises trailing
 * slashes, and applies per-site mobile↔desktop rewrites. Returns both
 * the rewritten URL AND a deterministic hash that participates in the
 * content-fetch cache key.
 *
 * RULE_VERSION is bumped on shape changes; a higher version forces the
 * cache to miss for previously-cached URLs without manual invalidation.
 */

const RULE_VERSION = 1

const TRACKING_PARAM_PREFIXES = ['utm_']
const TRACKING_PARAM_NAMES = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'yclid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'vero_id',
  'vero_conv',
  'oly_anon_id',
  'oly_enc_id',
  's_cid',
  'wickedid',
])

interface MobileDesktopRule {
  pattern: RegExp
  rewrite: (host: string) => string
}

const MOBILE_TO_DESKTOP: MobileDesktopRule[] = [
  { pattern: /^m\.wikipedia\.org$/i, rewrite: () => 'wikipedia.org' },
  { pattern: /^([a-z]{2})\.m\.wikipedia\.org$/i, rewrite: (h) => h.replace('.m.', '.') },
  { pattern: /^m\.facebook\.com$/i, rewrite: () => 'www.facebook.com' },
  { pattern: /^m\.youtube\.com$/i, rewrite: () => 'www.youtube.com' },
  { pattern: /^mobile\.twitter\.com$/i, rewrite: () => 'twitter.com' },
  { pattern: /^mobile\.x\.com$/i, rewrite: () => 'x.com' },
]

export interface URLTransform {
  /** Rule version this transform was produced by (mixed into the hash). */
  version: number
  /** Apply the canonicalisation to a single URL. */
  transform(url: string): string
  /** Stable 8-char hex hash of the canonical URL. */
  hash(url: string): string
}

export function buildURLTransform(): URLTransform {
  const transform = (raw: string): string => {
    let parsed: URL
    try {
      parsed = new URL(raw)
    } catch {
      return raw
    }
    let host = parsed.host
    for (const rule of MOBILE_TO_DESKTOP) {
      if (rule.pattern.test(host)) {
        host = rule.rewrite(host)
        break
      }
    }
    parsed.host = host
    // Strip tracking params.
    const survivingParams: [string, string][] = []
    for (const [key, value] of parsed.searchParams) {
      const k = key.toLowerCase()
      if (TRACKING_PARAM_NAMES.has(k)) continue
      if (TRACKING_PARAM_PREFIXES.some((p) => k.startsWith(p))) continue
      survivingParams.push([key, value])
    }
    parsed.search = ''
    for (const [key, value] of survivingParams) {
      parsed.searchParams.append(key, value)
    }
    // Normalise trailing slash on the path (but never on root '/').
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/u, '')
    }
    parsed.hash = ''
    return parsed.toString().replace(/\?$/, '')
  }

  const hash = (raw: string): string => {
    const canonical = transform(raw) + '|v' + RULE_VERSION
    let h = 5381
    for (let i = 0; i < canonical.length; i += 1) {
      h = ((h << 5) + h + canonical.charCodeAt(i)) | 0
    }
    return (h >>> 0).toString(16).padStart(8, '0')
  }

  return { version: RULE_VERSION, transform, hash }
}

let singleton: URLTransform | null = null

export function getURLTransform(): URLTransform {
  if (!singleton) singleton = buildURLTransform()
  return singleton
}

export function resetURLTransform(): void {
  singleton = null
}
