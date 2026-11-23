import type { ITerminalOptions, ITheme } from '@inspector/ghostty-terminal'
import { DEFAULT_TERMINAL_ROWS } from './terminal-constants'

export type TerminalDocumentTheme = 'light' | 'dark'
export const DEFAULT_TERMINAL_FONT_SIZE = 12

const GHOSTTY_LIGHT_THEME = {
  background: '#fcfcfb', black: '#24292f', blue: '#376fa8',
  brightBlack: '#57606a', brightBlue: '#218bff', brightCyan: '#3192aa',
  brightGreen: '#1a7f37', brightMagenta: '#8250df', brightRed: '#cf222e',
  brightWhite: '#f6f8fa', brightYellow: '#9a6700', cursor: '#111827',
  cyan: '#1b7c83', foreground: '#24292f', green: '#116329', magenta: '#8250df',
  red: '#b34e49', selectionBackground: '#dbeafe', white: '#eaeef2', yellow: '#916b24',
}

const GHOSTTY_DARK_THEME = {
  background: '#0f0f0f', black: '#25272b', blue: '#7ba5d6',
  brightBlack: '#6b7280', brightBlue: '#93c5fd', brightCyan: '#67e8f9',
  brightGreen: '#6ee7b7', brightMagenta: '#d8b4fe', brightRed: '#fca5a5',
  brightWhite: '#ffffff', brightYellow: '#fcd34d', cursor: '#f9fafb',
  cyan: '#78b7c0', foreground: '#d4d4d4', green: '#91b780', magenta: '#b19acb',
  red: '#d7827e', selectionBackground: '#303747', white: '#d4d4d4', yellow: '#d3b477',
}

export type TerminalThemeColors = { background: string; foreground: string; accent: string }

function channels(hex: string): number[] {
  return [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16))
}

function mix(base: string, tint: string, amount: number): string {
  const target = channels(tint)
  return '#' + channels(base).map((value, index) => Math.round(value * (1 - amount) + target[index] * amount)
    .toString(16).padStart(2, '0')).join('')
}

function luminance(hex: string): number {
  const linear = channels(hex).map(value => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
}

function contrast(a: string, b: string): number {
  const first = luminance(a), second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** Keep custom/profile accents readable, including graphite and pale light-mode colors. */
function readable(color: string, background: string, minimum: number): string {
  const endpoint = contrast('#ffffff', background) > contrast('#000000', background) ? '#ffffff' : '#000000'
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(color, endpoint, step / 20)
    if (contrast(candidate, background) >= minimum) return candidate
  }
  return endpoint
}

export function getGhosttyTheme(documentTheme: TerminalDocumentTheme, colors?: TerminalThemeColors): Required<ITheme> {
  const theme = { ...(documentTheme === 'dark' ? GHOSTTY_DARK_THEME : GHOSTTY_LIGHT_THEME) }
  const background = colors?.background ?? theme.background
  const foreground = readable(colors?.foreground ?? theme.foreground, background, 7)
  const accent = colors?.accent ?? (documentTheme === 'dark' ? '#7f96ff' : '#4365f5')
  // A small shared tint harmonizes the palette without turning errors/successes
  // into the profile color. Explicit truecolor output still belongs to the app.
  for (const key of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightBlack'] as const) {
    theme[key] = readable(mix(theme[key], accent, 0.06), background, 4.5)
  }
  const cursor = readable(accent, background, 3)
  const selectionBackground = mix(background, accent, 0.22)
  return { ...theme, background, foreground, cursor,
    cursorAccent: readable(background, cursor, 4.5),
    selectionBackground, selectionForeground: readable(foreground, selectionBackground, 4.5) }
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
    cursorStyle: 'block',
    fontFamily: 'Menlo, "SFMono-Regular", Consolas, "Liberation Mono", monospace',
    fontSize,
    rows: DEFAULT_TERMINAL_ROWS,
    scrollback: 5_000,
    smoothScrollDuration: 0,
    theme: getGhosttyTheme(documentTheme),
  }
}
