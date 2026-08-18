import {
  CHROME_URL_PREFIX,
  LEGACY_BROWSER_SHELL_URL_PREFIX,
  RADIUS_URL_PREFIX,
} from '@shared/internal-pages/urls'

// Address-bar-side helpers for the bookmark feature.
//
// `isBookmarkableUrl` decides whether the bookmark icon is enabled for
// the currently-displayed URL. The list intentionally includes a few
// safe non-http schemes (file:// for local files the user opened) but
// rejects in-app chrome, Radius internal pages, and the explicit blank page
// so the icon doesn't tease an action that would just silently no-op.

const REJECTED_PREFIXES = [
  CHROME_URL_PREFIX,
  RADIUS_URL_PREFIX,
  LEGACY_BROWSER_SHELL_URL_PREFIX,
  'devtools://',
  'view-source:',
  'data:',
] as const

export function isBookmarkableUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const trimmed = url.trim()
  if (trimmed.length === 0) return false
  if (trimmed.toLowerCase() === 'about:blank') return false

  const lower = trimmed.toLowerCase()
  for (const prefix of REJECTED_PREFIXES) {
    if (lower.startsWith(prefix)) return false
  }

  // Anything left that has a scheme is fair game (https / http / file /
  // ftp / etc). Bare paths and search-style inputs aren't bookmarkable.
  return /^[a-z][a-z\d+\-.]*:/i.test(trimmed)
}
