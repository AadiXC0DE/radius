import { isChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import { parseSolCoreExtensionSurfaceUrl } from '../../../../shared/sol-core-surfaces/urls.ts'

const SOL_INTERNAL_PAGE_FAVICON_LIGHT_COLOR = '#22201A'
const SOL_INTERNAL_PAGE_FAVICON_DARK_COLOR = '#FFFFFF'

const SOL_INTERNAL_PAGE_FAVICON_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAFTklEQVR42u2aW28UZRjHfzu728NSFkrDFgQqlkSqlVhBjQYv1BgPkSu/gVd8Ab+CN34FL4wmeqnBCxLi4U69UAlEqniI4GqhpRS6pWV72Jnxov83vpnsdnemM9MhzpM8WdjMdmae9//8nyPkkksuueSSSy655PL/lELCf7sEnAVeA44Bo8BuoNzhN+vAPeAm8AfwOfAh4Eszb4CCpQAOcADYBwwBA0A/UJSa63zABVrAGrAKLAMLwJz18n6Sxogqjk66kDJyY7ln3A89ANQsHZHuEfR36Zo+IaCk37WEgHWgCazIFRrAbSHhlnReKMnEyReAp4GPgV+ApQBMk9AGcAX4AHhcz+BEfYlSDIZYBf7Wyd4Bhq2T7hfhFfWQjmW4duIDnqWtAC/cA+6KJP8RYtgOJxS2efpuDy6xC6hIDfzLHVxgw3rZ+9KVLpA3CPCiGCIODhgGxoDDwEGFuhFgL1C12H9AL162CKwQOHlz4ut66aaiwZJO/o6iwg0hoC6XSN3vnwA+AX7XQ/o7pCvAVfHBsYBRE+UAV6cxo5OrWv7uWLC0P8OizbeQEfzckJs0hIbFqDxQIFqi4wW+HwSO6BTGgUekDwEnxAN+iPuZa5eAn/SS14E/La1bJGikGJYLonLAIeAZ4KRC0VHF/aqMUU4gx/CtPKEhLrgOTAMXge/1XaK+PwWcFyH5GdPbwKfA8TC5gRMCKb7Y/jkxfNZkBDit2qNndyuERIEnf34WeAqYkFFGAylvUnWByQQbIuFZccHPlhusWc+aaB7QL9+fEA9MKjye2E5q2kVawGX5/bRe/FfgrzaEGDsJjgFvAi+KC8aU3GRBmjLCReBr8dTNOG/w2BYJT8tSLwWycwP3bHfNgsJyVyn2aIBl+Zep9ooB7VbkxN0LsO/nKSmaV5X4GfCu3MNNggMcEeBp4AXgZRGgn2JTxNzrFvAF8A3wrfghEQ4YB84AL4nwRlXdpd0J6mSMluqCWaHgK/FAPa6b/JbBxKebfhcnAo4ArwsBkyp7h6zW1k6evmd1k2csBFwQIhLhgJPA8+KAV9T13SkO+NLigEtJcUBFOcAZ5QCHu/T305YNRSiTC5wTOcbWPJ1QKNwqLrsp5QF258jtcM2cDinWTLAGvCEeOAU8LBRkQZbUI/hRmeAFJUOJ1gKOaoHjqgFMHTCVIBe4eslpkd0V1QL1NDpCpsLaKwI8BTyqmqCm73crOiRJfqZJapoidRnhB4W+5TDVYK9iQt1bSjiyGvsXVawVeg3PxZBIKanPN5LwSUeRG2L+c+pY9TQwieqr++UCU6oUj6oTM6yQ2RdzmuzJ/9fYHJaY6dA1FT2XxA130+gKO22qrIq4wHSExxUlDlld4SiJjpkDzsjXTUf4mv6/mnZX2NEfnwTeUWF0QOTX6dTtmUCYtji03wXwrelRQ+nuZeA9GSfUrHA7g5GW2mJV9QLTlD6hDvUG3V5q/6Rmg1VB/aC0ptpgn7UTUJGx+gKzwaCfB2eDK1IzGzR7ArMivRmFvdQXJHqZyDp68SF9Dgamw+U2sLanw00R3rL+7W1xH8dKi1NDgOGDJ4G3lRSNKhIM8t+EqGS1zaIwvzGM2RxZFAKuAu8rCYq8I1CKyScrgv6YDBBHW9ycbFnGrMogQzLKQJvBzY7vCJWUJO2XdtoRsjfFaLMhZnaEFuX3C2yOvub16UH2tsScB3EzLYk9QTv2O6rLa0LAYGBFxoavvQ/UFALmxPTB/UA/TsjGXa3ZmZzD5pboq8oOTdJU6fDb+wp5s2xuip4HPsricmQuueSSSy655JJLLrk84PIvKBxzMxOuIvMAAAAASUVORK5CYII='
const SOL_INTERNAL_PAGE_DARK_FAVICON_PNG_BASE64 = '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'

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

const CHAT_PAGE_STREAMING_FAVICON_SVG = createChatPageStreamingFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_LIGHT_COLOR)
const CHAT_PAGE_STREAMING_DARK_FAVICON_SVG = createChatPageStreamingFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_DARK_COLOR)
const CHAT_PAGE_CONVERSATION_FAVICON_SVG = createChatPageConversationFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_LIGHT_COLOR)
const CHAT_PAGE_CONVERSATION_DARK_FAVICON_SVG = createChatPageConversationFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_DARK_COLOR)
const CHAT_PAGE_DONE_FAVICON_SVG = createChatPageDoneFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_LIGHT_COLOR)
const CHAT_PAGE_DONE_DARK_FAVICON_SVG = createChatPageDoneFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_DARK_COLOR)

export type BrowserTabFaviconStatus = 'streaming' | 'done'
export type BrowserTabFaviconTheme = 'light' | 'dark'

export const SOL_INTERNAL_PAGE_FAVICON_DATA_URI = `data:image/png;base64,${SOL_INTERNAL_PAGE_FAVICON_PNG_BASE64}`
export const SOL_INTERNAL_PAGE_DARK_FAVICON_DATA_URI = `data:image/png;base64,${SOL_INTERNAL_PAGE_DARK_FAVICON_PNG_BASE64}`

export const CHAT_PAGE_STREAMING_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_STREAMING_FAVICON_SVG)
export const CHAT_PAGE_STREAMING_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_STREAMING_DARK_FAVICON_SVG)

export const CHAT_PAGE_CONVERSATION_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_CONVERSATION_FAVICON_SVG)
export const CHAT_PAGE_CONVERSATION_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_CONVERSATION_DARK_FAVICON_SVG)

export const CHAT_PAGE_DONE_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_DONE_FAVICON_SVG)
export const CHAT_PAGE_DONE_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_DONE_DARK_FAVICON_SVG)

function normalizeFaviconTheme(theme?: BrowserTabFaviconTheme | null): BrowserTabFaviconTheme {
  return theme === 'dark' ? 'dark' : 'light'
}

export function getSolInternalPageFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? SOL_INTERNAL_PAGE_DARK_FAVICON_DATA_URI
    : SOL_INTERNAL_PAGE_FAVICON_DATA_URI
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
// Empty chat pages use the Sol logomark. Once the conversation has message
// activity it uses Lucide's chat bubble; active agent runs swap in the animated
// three-ball indicator; completed-but-unviewed chats add a blue unread dot.
export const CHAT_PAGE_FAVICON_DATA_URI = SOL_INTERNAL_PAGE_FAVICON_DATA_URI

const TERMINAL_PAGE_FAVICON_LIGHT_COLOR = '#24292f'

function createTerminalPageFaviconSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" color="${color}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/></svg>`
}

const TERMINAL_PAGE_FAVICON_SVG = createTerminalPageFaviconSvg(TERMINAL_PAGE_FAVICON_LIGHT_COLOR)
const TERMINAL_PAGE_DARK_FAVICON_SVG = createTerminalPageFaviconSvg(SOL_INTERNAL_PAGE_FAVICON_DARK_COLOR)

export const TERMINAL_PAGE_FAVICON_DATA_URI = encodeSvgDataUri(TERMINAL_PAGE_FAVICON_SVG)
export const TERMINAL_PAGE_DARK_FAVICON_DATA_URI = encodeSvgDataUri(TERMINAL_PAGE_DARK_FAVICON_SVG)

export function getTerminalPageFaviconDataUri(theme?: BrowserTabFaviconTheme | null): string {
  return normalizeFaviconTheme(theme) === 'dark'
    ? TERMINAL_PAGE_DARK_FAVICON_DATA_URI
    : TERMINAL_PAGE_FAVICON_DATA_URI
}

// This is used by React chrome to mark legacy dark artwork that should be
// inverted in dark contexts. Theme-specific white artwork intentionally does not
// match here, because they are already the final rendered color.
export function isSolInternalPageFavicon(favicon: string | null | undefined): boolean {
  const normalizedFavicon = favicon?.trim()
  return normalizedFavicon === SOL_INTERNAL_PAGE_FAVICON_DATA_URI ||
    normalizedFavicon === CHAT_PAGE_STREAMING_FAVICON_DATA_URI
}

export const DIFFS_PAGE_FAVICON_DATA_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAACXBIWXMAAAPoAAAD6AG1e1JrAAABQklEQVR4nO2YsY3CMBiF3wgZIaNkhIzAJrDBlae4oTkluqRIMoFHYARKpBDJHQUURo5+R1bwcTmwERx+0pMby/+XZzcvQNBtigAsAXAA0oM3ABYvCxQD2HoCkRNvad5VaRi1JpSWa6WTOdYZC/K46WNXxKwredZXgvWVdOGs+64/d0VMEBpqZQPakNWGVMFkFhCtu6D2pSCohOapt3oh826RdVVtO8wF0OCu5JTSOPMq0E8Had19dftSTObOA5qjW6ECEPOREPP1qANQ/6CEmEP/CeiBkgHISUKnvJW+HYBOb5HQHL0n0PGrEU91Zc8GFB3zlvuEOeRN8xsQN5pqItZF7Cslda5cD60jNZrshVbksZeJAaqtXUEMzltOMGYvs9bqaLJJreoLXCuiPmbOea1ur6Vi1E3WtTk9Dx//DfC/dQYPvxW8Y+T3cAAAAABJRU5ErkJggg=='

function isDiffsPageProtocol(url: URL): boolean {
  return url.protocol === 'sol:' || url.protocol === 'browser-shell:'
}

function isDiffsPageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    if (parseSolCoreExtensionSurfaceUrl(rawUrl)?.surfaceName === 'diffs') return true
    const url = new URL(rawUrl)
    return isDiffsPageProtocol(url) && url.hostname === 'diffs'
  } catch {
    return false
  }
}

function isBrowserShellInternalPageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const protocol = new URL(rawUrl).protocol
    return protocol === 'sol:' || protocol === 'browser-shell:' || protocol === 'chrome:'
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
    return [getSolInternalPageFaviconDataUri(theme)]
  }

  if (isDiffsPageUrl(url)) {
    return [DIFFS_PAGE_FAVICON_DATA_URI]
  }

  if (isBrowserShellInternalPageUrl(url)) {
    return [getSolInternalPageFaviconDataUri(theme)]
  }

  return normalizeFavicons(favicons, fallback)
}
