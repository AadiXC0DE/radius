export type BrowserShellWindowOpenDisposition =
  | 'default'
  | 'foreground-tab'
  | 'background-tab'
  | 'new-window'
  | 'other'

export type BrowserShellWindowOpenDetails = {
  url: string
  disposition: BrowserShellWindowOpenDisposition
  postBody?: unknown
}

export type BrowserShellWindowOpenDecision =
  | { kind: 'tab'; url: string; active: boolean }
  | { kind: 'window'; url: string }
  | {
    kind: 'deny'
    reason: 'invalid-url' | 'post-body' | 'unsupported-disposition' | 'unsupported-protocol'
  }

type BrowserShellWindowOpenHandlerOptions = {
  openTab: (url: string, active: boolean) => void
  openWindow: (url: string) => void
  onDenied?: (details: BrowserShellWindowOpenDetails, reason: Extract<BrowserShellWindowOpenDecision, { kind: 'deny' }>['reason']) => void
}

const BROWSER_SHELL_TAB_PROTOCOLS = new Set([
  'chrome:',
  'http:',
  'https:',
  'radius:',
])

export function resolveBrowserShellWindowOpen(
  details: BrowserShellWindowOpenDetails,
): BrowserShellWindowOpenDecision {
  if (details.postBody != null) {
    return { kind: 'deny', reason: 'post-body' }
  }

  let url: URL
  try {
    url = new URL(details.url)
  } catch {
    return { kind: 'deny', reason: 'invalid-url' }
  }

  if (!BROWSER_SHELL_TAB_PROTOCOLS.has(url.protocol)) {
    return { kind: 'deny', reason: 'unsupported-protocol' }
  }

  switch (details.disposition) {
    case 'background-tab':
      return { kind: 'tab', url: url.href, active: false }
    case 'new-window':
      return { kind: 'window', url: url.href }
    case 'default':
    case 'foreground-tab':
      return { kind: 'tab', url: url.href, active: true }
    case 'other':
      return { kind: 'deny', reason: 'unsupported-disposition' }
  }
}

export function createBrowserShellWindowOpenHandler({
  openTab,
  openWindow,
  onDenied,
}: BrowserShellWindowOpenHandlerOptions) {
  return (details: BrowserShellWindowOpenDetails) => {
    const decision = resolveBrowserShellWindowOpen(details)
    if (decision.kind === 'tab') {
      openTab(decision.url, decision.active)
    } else if (decision.kind === 'window') {
      openWindow(decision.url)
    } else {
      onDenied?.(details, decision.reason)
    }

    // Radius owns all shell-level navigations. Never let Electron create an
    // unmanaged child BrowserWindow for target=_blank or window.open().
    return { action: 'deny' as const }
  }
}
