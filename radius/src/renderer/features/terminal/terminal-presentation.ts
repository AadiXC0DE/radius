import type { ITerminalOptions, ITheme } from '@inspector/ghostty-terminal'
import { DEFAULT_TERMINAL_ROWS } from './terminal-constants'

export type TerminalDocumentTheme = 'light' | 'dark'
export const DEFAULT_TERMINAL_FONT_SIZE = 12

const GHOSTTY_LIGHT_THEME: ITheme = {
  background: '#ffffff', black: '#24292f', blue: '#0969da',
  brightBlack: '#57606a', brightBlue: '#218bff', brightCyan: '#3192aa',
  brightGreen: '#1a7f37', brightMagenta: '#8250df', brightRed: '#cf222e',
  brightWhite: '#f6f8fa', brightYellow: '#9a6700', cursor: '#111827',
  cyan: '#1b7c83', foreground: '#24292f', green: '#116329', magenta: '#8250df',
  red: '#cf222e', selectionBackground: '#dbeafe', white: '#eaeef2', yellow: '#9a6700',
}

const GHOSTTY_DARK_THEME: ITheme = {
  background: '#0a0a0a', black: '#1f2937', blue: '#60a5fa',
  brightBlack: '#6b7280', brightBlue: '#93c5fd', brightCyan: '#67e8f9',
  brightGreen: '#6ee7b7', brightMagenta: '#d8b4fe', brightRed: '#fca5a5',
  brightWhite: '#ffffff', brightYellow: '#fcd34d', cursor: '#f9fafb',
  cyan: '#22d3ee', foreground: '#e5e7eb', green: '#34d399', magenta: '#c084fc',
  red: '#f87171', selectionBackground: '#1d4ed8', white: '#e5e7eb', yellow: '#fbbf24',
}

export function getGhosttyTheme(documentTheme: TerminalDocumentTheme): ITheme {
  // Options may be mutated by an individual terminal; don't share that object.
  return { ...(documentTheme === 'dark' ? GHOSTTY_DARK_THEME : GHOSTTY_LIGHT_THEME) }
}

/** Presentation only. Callers decide whether to supply a saved font size. */
export function createTerminalPresentationOptions(
  documentTheme: TerminalDocumentTheme,
  fontSize = DEFAULT_TERMINAL_FONT_SIZE,
): ITerminalOptions {
  return {
    convertEol: false,
    macOptionIsMeta: true,
    cursorBlink: true,
    cursorStyle: 'bar',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize,
    rows: DEFAULT_TERMINAL_ROWS,
    scrollback: 5_000,
    smoothScrollDuration: 0,
    theme: getGhosttyTheme(documentTheme),
  }
}
