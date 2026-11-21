import type { Terminal } from '@inspector/ghostty-terminal'
import { getGhosttyTheme, type TerminalDocumentTheme } from './terminal-presentation'

/** Profile events also reach pages through the preload bridge in development. */
export function applyTerminalProfileColor(document: Document, colorHex: unknown): void {
  if (typeof colorHex !== 'string' || !/^#[\da-f]{6}$/i.test(colorHex)) return
  document.documentElement.style.setProperty('--terminal-profile-accent', colorHex)
}

export function getDocumentTerminalTheme(document: Document): TerminalDocumentTheme {
  const root = document.documentElement
  return root.dataset.theme === 'dark' || root.classList.contains('dark') ? 'dark' : 'light'
}

/** Resolve CSS colors to opaque sRGB hex: Ghostty's parser cannot consume
 * color-mix(), Display P3, or CSS variables directly. This canvas is only read
 * on appearance changes, never on the terminal's rendering/input hot path.
 */
export function subscribeTerminalTheme(terminal: Terminal, host: HTMLElement): () => void {
  const document = host.ownerDocument
  const window = document.defaultView
  if (!window) return () => {}
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  let previous = ''
  const update = () => {
    if (!host.isConnected) return
    const mode = getDocumentTerminalTheme(document)
    const fallback = getGhosttyTheme(mode)
    const styles = window.getComputedStyle(host)
    const color = (name: string, fallbackColor: string): string => {
      const value = styles.getPropertyValue(name).trim()
      if (!context || !value || !window.CSS.supports('color', value)) return fallbackColor
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = fallbackColor
      context.fillRect(0, 0, 1, 1)
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      return '#' + Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
        .map(channel => channel.toString(16).padStart(2, '0')).join('')
    }
    const theme = getGhosttyTheme(mode, {
      background: color('--terminal-background', fallback.background),
      foreground: color('--terminal-foreground', fallback.foreground),
      accent: color('--terminal-accent', mode === 'dark' ? '#7f96ff' : '#4365f5'),
    })
    const key = JSON.stringify(theme)
    if (key === previous) return
    previous = key
    terminal.options.theme = theme
  }
  update()
  const observer = new window.MutationObserver(update)
  // Profile colors can live on the chat/frame ancestor rather than <html>.
  // Observe only that chain, not terminal output or other document subtrees.
  for (let element = host.parentElement; element; element = element.parentElement) {
    observer.observe(element, { attributes: true,
      attributeFilter: ['class', 'style', 'data-theme', 'data-private-browsing'] })
  }
  return () => observer.disconnect()
}
