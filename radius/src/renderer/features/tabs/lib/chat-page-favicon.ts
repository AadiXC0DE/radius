import { isChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import {
  parseFileViewerPageUrl,
  parseProjectSettingsPageUrl,
} from '../../../../shared/internal-pages/urls.ts'
import { parseRadiusCoreSurfaceUrl } from '../../../../shared/radius-core-surfaces/urls.ts'
import type { TerminalCliAppId } from '../../../../shared/terminal/cli-apps.ts'

const RADIUS_INTERNAL_PAGE_FAVICON_LIGHT_COLOR = '#22201A'
const RADIUS_INTERNAL_PAGE_FAVICON_DARK_COLOR = '#FFFFFF'

const RADIUS_INTERNAL_PAGE_FAVICON_PNG_BASE64 = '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'
const RADIUS_INTERNAL_PAGE_DARK_FAVICON_PNG_BASE64 = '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'

function createChatPageStreamingFaviconSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none" color="${color}"><circle cx="8" cy="20" r="3.4" fill="currentColor" opacity="0.45"><animate attributeName="cy" values="20;12;20;20" keyTimes="0;0.35;0.7;1" dur="0.9s" begin="0s" repeatCount="indefinite" calcMode="spline" keySplines="0.33 0 0.67 1;0.33 0 0.67 1;0 0 1 1"/><animate attributeName="opacity" values="0.45;1;0.45;0.45" keyTimes="0;0.35;0.7;1" dur="0.9s" begin="0s" repeatCount="indefinite"/></circle><circle cx="16" cy="20" r="3.4" fill="currentColor" opacity="0.45"><animate attributeName="cy" values="20;12;20;20" keyTimes="0;0.35;0.7;1" dur="0.9s" begin="0.12s" repeatCount="indefinite" calcMode="spline" keySplines="0.33 0 0.67 1;0.33 0 0.67 1;0 0 1 1"/><animate attributeName="opacity" values="0.45;1;0.45;0.45" keyTimes="0;0.35;0.7;1" dur="0.9s" begin="0.12s" repeatCount="indefinite"/></circle><circle cx="24" cy="20" r="3.4" fill="currentColor" opacity="0.45"><animate attributeName="cy" values="20;12;20;20" keyTimes="0;0.35;0.7;1" dur="0.9s" begin="0.24s" repeatCount="indefinite" calcMode="spline" keySplines="0.33 0 0.67 1;0.33 0 0.67 1;0 0 1 1"/><animate attributeName="opacity" values="0.45;1;0.45;0.45" keyTimes="0;0.35;0.7;1" dur="0.9s" begin="0.24s" repeatCount="indefinite"/></circle></svg>`
}

const CHAT_PAGE_MESSAGE_CIRCLE_PATH = '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>'
const CHAT_PAGE_REVIEW_DOT_COLOR = '#2F80ED'
const CHAT_PAGE_REVIEW_DOT_STROKE_COLOR = '#FFFFFF'

function createChatPageConversationFaviconSvg(strokeColor: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CHAT_PAGE_MESSAGE_CIRCLE_PATH}</svg>`
}

function createChatPageDoneFaviconSvg(strokeColor: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CHAT_PAGE_MESSAGE_CIRCLE_PATH}<circle cx="18.5" cy="5.5" r="4" fill="${CHAT_PAGE_REVIEW_DOT_COLOR}" stroke="${CHAT_PAGE_REVIEW_DOT_STROKE_COLOR}" stroke-width="2"/></svg>`
}

function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const CHAT_PAGE_STREAMING_FAVICON_SVG = createChatPageStreamingFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_LIGHT_COLOR)
const CHAT_PAGE_STREAMING_DARK_FAVICON_SVG = createChatPageStreamingFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_DARK_COLOR)
const CHAT_PAGE_CONVERSATION_FAVICON_SVG = createChatPageConversationFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_LIGHT_COLOR)
const CHAT_PAGE_CONVERSATION_DARK_FAVICON_SVG = createChatPageConversationFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_DARK_COLOR)
const CHAT_PAGE_DONE_FAVICON_SVG = createChatPageDoneFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_LIGHT_COLOR)
const CHAT_PAGE_DONE_DARK_FAVICON_SVG = createChatPageDoneFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_DARK_COLOR)

export type BrowserTabFaviconStatus = 'streaming' | 'done'
export type BrowserTabFaviconTheme = 'light' | 'dark'

export const RADIUS_INTERNAL_PAGE_FAVICON_DATA_URI = `data:image/png;base64,${RADIUS_INTERNAL_PAGE_FAVICON_PNG_BASE64}`
export const RADIUS_INTERNAL_PAGE_DARK_FAVICON_DATA_URI = `data:image/png;base64,${RADIUS_INTERNAL_PAGE_DARK_FAVICON_PNG_BASE64}`

export const CHAT_PAGE_STREAMING_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_STREAMING_FAVICON_SVG)
export const CHAT_PAGE_STREAMING_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_STREAMING_DARK_FAVICON_SVG)

export const CHAT_PAGE_CONVERSATION_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_CONVERSATION_FAVICON_SVG)
export const CHAT_PAGE_CONVERSATION_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_CONVERSATION_DARK_FAVICON_SVG)

export const CHAT_PAGE_DONE_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_DONE_FAVICON_SVG)
export const CHAT_PAGE_DONE_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_DONE_DARK_FAVICON_SVG)

function normalizeFaviconTheme(theme?: BrowserTabFaviconTheme | null): BrowserTabFaviconTheme {
  return theme === 'dark' ? 'dark' : 'light'
}

export function getRadiusInternalPageFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? RADIUS_INTERNAL_PAGE_DARK_FAVICON_DATA_URI
    : RADIUS_INTERNAL_PAGE_FAVICON_DATA_URI
}

export function getChatPageStreamingFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? CHAT_PAGE_STREAMING_DARK_FAVICON_DATA_URI
    : CHAT_PAGE_STREAMING_FAVICON_DATA_URI
}

export function getChatPageConversationFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? CHAT_PAGE_CONVERSATION_DARK_FAVICON_DATA_URI
    : CHAT_PAGE_CONVERSATION_FAVICON_DATA_URI
}

export function getChatPageDoneFaviconDataUri(_color?: string | null, theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? CHAT_PAGE_DONE_DARK_FAVICON_DATA_URI
    : CHAT_PAGE_DONE_FAVICON_DATA_URI
}

// Compatibility exports for callers that still think in chat-specific terms.
// Empty chat pages use the Radius logomark. Once the conversation has message
// activity it uses Lucide's chat bubble; active agent runs swap in the animated
// three-ball indicator; completed-but-unviewed chats add a blue unread dot.
export const CHAT_PAGE_FAVICON_DATA_URI = RADIUS_INTERNAL_PAGE_FAVICON_DATA_URI

const TERMINAL_PAGE_FAVICON_LIGHT_COLOR = '#24292f'

function createTerminalPageFaviconSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" color="${color}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/></svg>`
}

const TERMINAL_PAGE_FAVICON_SVG = createTerminalPageFaviconSvg(TERMINAL_PAGE_FAVICON_LIGHT_COLOR)
const TERMINAL_PAGE_DARK_FAVICON_SVG = createTerminalPageFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_DARK_COLOR)

export const TERMINAL_PAGE_FAVICON_DATA_URI = encodeSvgDataUri(TERMINAL_PAGE_FAVICON_SVG)
export const TERMINAL_PAGE_DARK_FAVICON_DATA_URI = encodeSvgDataUri(TERMINAL_PAGE_DARK_FAVICON_SVG)

export function getTerminalPageFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? TERMINAL_PAGE_DARK_FAVICON_DATA_URI
    : TERMINAL_PAGE_FAVICON_DATA_URI
}

// Claude Code mark from @lobehub/icons (`ClaudeCode.Color`, claudecode-color.svg),
// inlined like the other tab favicons. The brand orange reads on both themes.
const CLAUDE_CODE_FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none"><path clip-rule="evenodd" d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z" fill="#D97757" fill-rule="evenodd"/></svg>'

export const CLAUDE_CODE_TAB_FAVICON_DATA_URI = encodeSvgDataUri(CLAUDE_CODE_FAVICON_SVG)

// Tab favicon per known terminal CLI app (see shared/terminal/cli-apps.ts).
// Adding a provider means one descriptor there plus one entry here.
const TERMINAL_CLI_APP_FAVICON_DATA_URIS: Record<TerminalCliAppId, string> = {
  'claude-code': CLAUDE_CODE_TAB_FAVICON_DATA_URI,
}

export function getTerminalCliAppFaviconDataUri(
  cliAppId: TerminalCliAppId | null | undefined,
): string | null {
  return cliAppId ? TERMINAL_CLI_APP_FAVICON_DATA_URIS[cliAppId] ?? null : null
}

const PROJECT_SETTINGS_PAGE_FAVICON_LIGHT_COLOR = '#24292f'

function createProjectSettingsPageFaviconSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" color="${color}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`
}

const PROJECT_SETTINGS_PAGE_FAVICON_DATA_URI = encodeSvgDataUri(
  createProjectSettingsPageFaviconSvg(PROJECT_SETTINGS_PAGE_FAVICON_LIGHT_COLOR),
)
const PROJECT_SETTINGS_PAGE_DARK_FAVICON_DATA_URI = encodeSvgDataUri(
  createProjectSettingsPageFaviconSvg(RADIUS_INTERNAL_PAGE_FAVICON_DARK_COLOR),
)

export function getProjectSettingsPageFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? PROJECT_SETTINGS_PAGE_DARK_FAVICON_DATA_URI
    : PROJECT_SETTINGS_PAGE_FAVICON_DATA_URI
}

// This is used by React chrome to mark legacy dark artwork that should be
// inverted in dark contexts. Theme-specific white artwork intentionally does not
// match here, because they are already the final rendered color.
export function isRadiusInternalPageFavicon(favicon: string | null | undefined): boolean {
  const normalizedFavicon = favicon?.trim()
  return normalizedFavicon === RADIUS_INTERNAL_PAGE_FAVICON_DATA_URI ||
    normalizedFavicon === CHAT_PAGE_STREAMING_FAVICON_DATA_URI
}

export const DIFFS_PAGE_FAVICON_DATA_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAACXBIWXMAAAPoAAAD6AG1e1JrAAABQklEQVR4nO2YsY3CMBiF3wgZIaNkhIzAJrDBlae4oTkluqRIMoFHYARKpBDJHQUURo5+R1bwcTmwERx+0pMby/+XZzcvQNBtigAsAXAA0oM3ABYvCxQD2HoCkRNvad5VaRi1JpSWa6WTOdYZC/K46WNXxKwredZXgvWVdOGs+64/d0VMEBpqZQPakNWGVMFkFhCtu6D2pSCohOapt3oh826RdVVtO8wF0OCu5JTSOPMq0E8Had19dftSTObOA5qjW6ECEPOREPP1qANQ/6CEmEP/CeiBkgHISUKnvJW+HYBOb5HQHL0n0PGrEU91Zc8GFB3zlvuEOeRN8xsQN5pqItZF7Cslda5cD60jNZrshVbksZeJAaqtXUEMzltOMGYvs9bqaLJJreoLXCuiPmbOea1ur6Vi1E3WtTk9Dx//DfC/dQYPvxW8Y+T3cAAAAABJRU5ErkJggg=='

const FILE_PAGE_FAVICON_EXTENSION_COLORS: Record<string, string> = {
  bash: '#627379',
  c: '#498ba7',
  cc: '#498ba7',
  cjs: '#b7b73b',
  conf: '#627379',
  cpp: '#498ba7',
  css: '#498ba7',
  csv: '#7fae42',
  go: '#498ba7',
  h: '#9068b0',
  hpp: '#9068b0',
  html: '#cc6d2e',
  java: '#b8383d',
  js: '#b7b73b',
  json: '#b7b73b',
  jsx: '#498ba7',
  kt: '#cc6d2e',
  lock: '#627379',
  md: '#498ba7',
  mdx: '#498ba7',
  mjs: '#b7b73b',
  php: '#9068b0',
  py: '#498ba7',
  rb: '#b8383d',
  rs: '#627379',
  scss: '#dd4b78',
  sh: '#627379',
  sql: '#dd4b78',
  svg: '#9068b0',
  swift: '#cc6d2e',
  ts: '#498ba7',
  tsx: '#498ba7',
  txt: '#627379',
  vue: '#7fae42',
  xml: '#cc6d2e',
  yaml: '#9068b0',
  yml: '#9068b0',
  zsh: '#627379',
}

function getFilePageFaviconExtension(path: string | null | undefined): string {
  const fileName = path?.trim().split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (!fileName) return ''
  const lastDot = fileName.lastIndexOf('.')
  if (lastDot <= 0 || lastDot === fileName.length - 1) return ''
  return fileName.slice(lastDot + 1)
}

function getFilePageFaviconLabel(extension: string): string {
  const label = extension.replace(/[^a-z0-9]/g, '').slice(0, 3).toUpperCase()
  return label || 'TXT'
}

function createFilePageFaviconSvg(path: string | null | undefined): string {
  const extension = getFilePageFaviconExtension(path)
  const label = getFilePageFaviconLabel(extension)
  const accentColor = FILE_PAGE_FAVICON_EXTENSION_COLORS[extension] ?? '#627379'
  const fontSize = label.length > 2 ? 8 : 9
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" data-radius-file-favicon="true"><path d="M8 3.5h11.2L26 10.3V28.5H8Z" fill="${accentColor}"/><path d="M19.2 3.5v7h6.8Z" fill="#FFFFFF" opacity="0.42"/><path d="M8 3.5h11.2L26 10.3V28.5H8Z" fill="none" stroke="rgba(0,0,0,0.18)" stroke-width="1"/><text x="17" y="22.2" text-anchor="middle" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="${fontSize}" font-weight="700" letter-spacing="0">${label}</text></svg>`
}

export function getFilePageFaviconDataUri(path: string | null | undefined): string {
  return encodeSvgDataUri(createFilePageFaviconSvg(path))
}

function isFilePageFaviconDataUri(favicon: string): boolean {
  if (!favicon.startsWith('data:image/svg+xml')) return false
  try {
    return decodeURIComponent(favicon.split(',')[1] ?? '').includes('data-radius-file-favicon="true"')
  } catch {
    return false
  }
}

function isRenderedFilePageFaviconDataUri(favicon: string): boolean {
  return favicon.startsWith('data:image/png')
}

function isDiffsPageProtocol(url: URL): boolean {
  return url.protocol === 'radius:'
}

function isDiffsPageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    if (parseRadiusCoreSurfaceUrl(rawUrl)?.surfaceName === 'diffs') return true
    const url = new URL(rawUrl)
    return isDiffsPageProtocol(url) && url.hostname === 'diffs'
  } catch {
    return false
  }
}

function isRadiusInternalPageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const protocol = new URL(rawUrl).protocol
    return protocol === 'radius:' || protocol === 'chrome:'
  } catch {
    return false
  }
}

function normalizeFavicons(
  favicons: readonly unknown[] | undefined,
  fallback: unknown,
): string[] {
  if (Array.isArray(favicons)) {
    return favicons
      .filter((favicon): favicon is string => typeof favicon === 'string' && favicon.length > 0)
  }
  return typeof fallback === 'string' && fallback.length > 0 ? [fallback] : []
}

export function getBrowserTabFaviconsForUrl(
  url: string | undefined,
  favicons: readonly unknown[] | undefined,
  fallback: unknown,
  status?: BrowserTabFaviconStatus | null,
  badgeColor?: string | null,
  faviconOverride?: string | null,
  theme?: BrowserTabFaviconTheme | null,
): string[] {
  const override = faviconOverride?.trim()
  if (override) return [override]

  if (isChatPageUrl(url)) {
    if (status === 'streaming') return [getChatPageStreamingFaviconDataUri(theme)]
    if (status === 'done') return [getChatPageDoneFaviconDataUri(badgeColor, theme)]
    return [getRadiusInternalPageFaviconDataUri(theme)]
  }

  if (isDiffsPageUrl(url)) {
    return [DIFFS_PAGE_FAVICON_DATA_URI]
  }

  const filePage = parseFileViewerPageUrl(url)
  if (filePage) {
    const pageFavicons = normalizeFavicons(favicons, fallback)
    const renderedFileFavicon = pageFavicons.find(isRenderedFilePageFaviconDataUri)
    const fileFavicon = pageFavicons.find(isFilePageFaviconDataUri)
    return [renderedFileFavicon ?? fileFavicon ?? getFilePageFaviconDataUri(filePage.filePath)]
  }

  if (parseProjectSettingsPageUrl(url)) {
    return [getProjectSettingsPageFaviconDataUri(theme)]
  }

  if (isRadiusInternalPageUrl(url)) {
    return [getRadiusInternalPageFaviconDataUri(theme)]
  }

  return normalizeFavicons(favicons, fallback)
}
