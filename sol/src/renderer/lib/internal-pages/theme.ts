export type InternalPageTheme = 'light' | 'dark'

export function applyInternalPageTheme(theme: InternalPageTheme): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

export function applyInternalPagePrivateState(offTheRecord: boolean): void {
  document.documentElement.dataset.privateBrowsing = offTheRecord ? 'true' : 'false'
}

export function registerInternalPageThemeBootstrap(): void {
  if (typeof window === 'undefined') return
  window.contentViewPage?.onMessage('theme:changed', (payload) => {
    const theme = (payload as { theme?: unknown } | null)?.theme
    if (theme === 'light' || theme === 'dark') {
      applyInternalPageTheme(theme)
    }
  })
  window.contentViewPage?.onMessage('profiles:updated', (payload) => {
    const offTheRecord = (payload as { offTheRecord?: unknown } | null)?.offTheRecord === true
    applyInternalPagePrivateState(offTheRecord)
  })
}
