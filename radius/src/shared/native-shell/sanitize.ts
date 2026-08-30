import type { NativeBrowserShellState } from './contracts'

export function sanitizeNativeBrowserShellState(value: unknown): NativeBrowserShellState {
  const input = value && typeof value === 'object' ? (value as Partial<NativeBrowserShellState>) : {}
  const shellId = String(input.shellId ?? '').slice(0, 256)
  return {
    shellId,
    profileName: String(input.profileName ?? 'Profile').slice(0, 160),
    accentColor: String(input.accentColor ?? '#7c5cff').slice(0, 16),
    dark: Boolean(input.dark),
    activeTabId:
      typeof input.activeTabId === 'number' &&
      Number.isInteger(input.activeTabId) &&
      input.activeTabId > 0
        ? input.activeTabId
        : null,
    activeUrl: String(input.activeUrl ?? '').slice(0, 16_384),
    canGoBack: Boolean(input.canGoBack),
    canGoForward: Boolean(input.canGoForward),
    loading: Boolean(input.loading),
    tabs: Array.isArray(input.tabs)
      ? input.tabs.slice(0, 500).flatMap((tab) => {
          const tabId = Number(tab?.tabId)
          if (!Number.isInteger(tabId) || tabId <= 0) return []
          return [
            {
              tabId,
              title: String(tab?.title ?? '').slice(0, 1_000),
              url: String(tab?.url ?? '').slice(0, 16_384),
              active: Boolean(tab?.active),
              pinned: Boolean(tab?.pinned),
              loading: Boolean(tab?.loading),
            },
          ]
        })
      : [],
  }
}
