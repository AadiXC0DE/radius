type BrowserShellClipboardHost = {
  writeClipboardText?: (text: string) => Promise<boolean>
}

function getBrowserShellClipboardHost(): BrowserShellClipboardHost | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as Window & { browserShell?: BrowserShellClipboardHost }).browserShell
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const browserShell = getBrowserShellClipboardHost()
  if (browserShell?.writeClipboardText) {
    try {
      if (await browserShell.writeClipboardText(text)) return true
    } catch {
      // Fall through to browser clipboard APIs outside Radius or on bridge failure.
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to the legacy synchronous copy path.
    }
  }

  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.cssText = 'position: fixed; left: -9999px; top: 0;'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    return document.execCommand('copy')
  } finally {
    document.body.removeChild(textarea)
  }
}
