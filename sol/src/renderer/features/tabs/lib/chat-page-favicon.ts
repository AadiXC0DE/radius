import { isChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import { parseSolCoreExtensionSurfaceUrl } from '../../../../shared/sol-core-surfaces/urls.ts'

const SOL_INTERNAL_PAGE_FAVICON_LIGHT_COLOR = '#22201A'
const SOL_INTERNAL_PAGE_FAVICON_DARK_COLOR = '#FFFFFF'

const SOL_INTERNAL_PAGE_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 313 292" fill="none" color="${SOL_INTERNAL_PAGE_FAVICON_LIGHT_COLOR}"><path d="M156.219 22.6675C97.9653 22.658 50.5874 28.4374 50.4072 33.6906C50.2318 38.9911 97.6144 42.0681 156.219 42.106C214.829 42.0728 262.211 38.9959 262.031 33.6906C261.851 28.4327 214.468 22.658 156.219 22.6675Z" fill="currentColor"/><path d="M156.22 6.94726e-06C126.114 -0.00473416 101.668 2.41797 101.616 4.81697C101.564 7.2302 126.014 8.74261 156.22 8.74735C186.425 8.73786 210.875 7.22545 210.823 4.81697C210.771 2.41797 186.321 -0.00473416 156.22 6.94726e-06Z" fill="currentColor"/><path d="M156.219 282.992C126.014 283.001 101.564 284.513 101.616 286.927C101.668 289.321 126.118 291.744 156.219 291.739C186.325 291.744 210.77 289.321 210.823 286.927C210.875 284.513 186.43 283.001 156.219 282.992ZM156.219 249.633C97.6097 249.671 50.2318 252.748 50.4072 258.049C50.5874 263.307 97.97 269.081 156.219 269.072C214.473 269.081 261.856 263.307 262.031 258.049C262.211 252.748 214.829 249.671 156.219 249.633Z" fill="currentColor"/><path d="M262.292 158.922C261.728 158.983 261.728 159.799 262.292 159.865C290.222 163.009 307.522 167.38 307.475 172.244C307.399 178.374 279.692 184.249 237.937 187.7C237.359 187.748 237.354 188.596 237.937 188.644C273.012 191.673 295.774 196.661 295.646 202.587C295.475 209.993 259.504 217.285 208.661 220.385C208.059 220.423 208.073 221.31 208.675 221.334C252.009 222.813 282.029 226.151 281.892 230.768C281.698 237.036 225.425 243.816 156.229 243.811C87.0372 243.816 30.7603 237.036 30.5659 230.768C30.4284 226.151 60.4491 222.818 103.783 221.334C104.385 221.315 104.399 220.423 103.797 220.385C52.9487 217.289 16.9826 209.998 16.812 202.587C16.684 196.666 39.446 191.678 74.5207 188.644C75.0991 188.592 75.0944 187.748 74.5207 187.7C32.7658 184.249 5.05876 178.374 4.98765 172.244C4.93549 167.38 22.2358 163.013 50.1704 159.87C50.7346 159.808 50.7346 158.988 50.1704 158.926C19.3247 155.598 0.00474111 150.9 0 145.865C0 140.834 19.3058 136.141 50.1277 132.812C50.6919 132.751 50.6919 131.935 50.1277 131.869C22.2216 128.73 4.93549 124.359 4.98765 119.499C5.05876 113.364 32.7753 107.49 74.5492 104.043C75.1276 103.996 75.1323 103.147 74.5492 103.1C39.4602 100.07 16.684 95.0827 16.8167 89.1563C16.9874 81.7507 52.9629 74.4589 103.816 71.3582C104.418 71.3203 104.404 70.4337 103.802 70.41C60.4633 68.9307 30.4332 65.5977 30.5707 60.9799C30.765 54.7074 87.042 47.9324 156.234 47.9324C225.425 47.9324 281.702 54.7074 281.897 60.9799C282.034 65.5977 252.004 68.9307 208.666 70.41C208.063 70.4289 208.049 71.3203 208.651 71.3582C259.504 74.4589 295.48 81.7459 295.651 89.1563C295.779 95.0827 273.007 100.07 237.918 103.1C237.34 103.152 237.345 103.996 237.918 104.043C279.687 107.49 307.404 113.364 307.484 119.499C307.532 124.359 290.251 128.726 262.344 131.869C261.78 131.931 261.78 132.751 262.344 132.812C293.166 136.141 312.463 140.834 312.467 145.865C312.467 150.9 293.147 155.598 262.302 158.922H262.292Z" fill="currentColor"/></svg>`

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

export const SOL_INTERNAL_PAGE_FAVICON_DATA_URI = encodeSvgDataUri(SOL_INTERNAL_PAGE_FAVICON_SVG)

export const CHAT_PAGE_STREAMING_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_STREAMING_FAVICON_SVG)
export const CHAT_PAGE_STREAMING_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_STREAMING_DARK_FAVICON_SVG)

export const CHAT_PAGE_CONVERSATION_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_CONVERSATION_FAVICON_SVG)
export const CHAT_PAGE_CONVERSATION_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_CONVERSATION_DARK_FAVICON_SVG)

export const CHAT_PAGE_DONE_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_DONE_FAVICON_SVG)
export const CHAT_PAGE_DONE_DARK_FAVICON_DATA_URI = encodeSvgDataUri(CHAT_PAGE_DONE_DARK_FAVICON_SVG)

function normalizeFaviconTheme(theme?: BrowserTabFaviconTheme | null): BrowserTabFaviconTheme {
  return theme === 'dark' ? 'dark' : 'light'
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

export function isSolInternalPageFavicon(favicon: string | null | undefined): boolean {
  const normalizedFavicon = favicon?.trim()
  return normalizedFavicon === SOL_INTERNAL_PAGE_FAVICON_DATA_URI ||
    normalizedFavicon === CHAT_PAGE_STREAMING_FAVICON_DATA_URI ||
    normalizedFavicon === TERMINAL_PAGE_FAVICON_DATA_URI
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
    return [SOL_INTERNAL_PAGE_FAVICON_DATA_URI]
  }

  if (isDiffsPageUrl(url)) {
    return [DIFFS_PAGE_FAVICON_DATA_URI]
  }

  if (isBrowserShellInternalPageUrl(url)) {
    return [SOL_INTERNAL_PAGE_FAVICON_DATA_URI]
  }

  return normalizeFavicons(favicons, fallback)
}
