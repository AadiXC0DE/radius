import * as React from 'react'

const PREFERS_DARK_QUERY = '(prefers-color-scheme: dark)'

function subscribePrefersColorScheme(notify: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const media = window.matchMedia(PREFERS_DARK_QUERY)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

function getPrefersDarkSnapshot(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia(PREFERS_DARK_QUERY).matches
}

function getServerSnapshot(): boolean {
  return false
}

/**
 * Track the OS-level `prefers-color-scheme` setting and toggle the
 * `dark` class on `<html>` accordingly.
 *
 * Uses `useSyncExternalStore` so the subscription + snapshot pair is
 * the only source of truth — no `useState` mirror, no effect that
 * mutates state in response to the media-query event. The DOM
 * `dark`-class side effect lives in its own commit-phase effect so the
 * external store stays pure.
 *
 * Returns the current `isDark` flag plus a `toggle` action so callers
 * can wire a manual override (e.g. via the theme keyboard shortcut).
 */
export function useDarkMode(): { isDark: boolean; toggle: () => void } {
  const prefersDark = React.useSyncExternalStore(
    subscribePrefersColorScheme,
    getPrefersDarkSnapshot,
    getServerSnapshot,
  )
  const [override, setOverride] = React.useState<boolean | null>(null)
  const isDark = override ?? prefersDark

  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark)
  }, [isDark])

  const toggle = React.useCallback(() => {
    setOverride((prev) => !(prev ?? prefersDark))
  }, [prefersDark])

  return { isDark, toggle }
}
