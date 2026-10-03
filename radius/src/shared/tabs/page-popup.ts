export const PAGE_POPUP_OPEN_WINDOW_CHANNEL = 'browser-shell:page-popup:open-window'
export const PAGE_POPUP_OPEN_TEST_BROWSER_WINDOW_CHANNEL = 'browser-shell:page-popup:open-test-browser-window'
export const PAGE_POPUP_COMPLETED_EVENT = 'browser-shell:page-popup:completed'

export const PAGE_POPUP_COMPLETION_CLOSE_DELAY_MS = 750

export interface BrowserShellPagePopupWindowFeatures {
  isPopup?: boolean
  width?: number
  height?: number
  x?: number
  y?: number
}

export interface BrowserShellOpenPagePopupWindowRequest {
  presentation?: 'page-popup' | 'browser-window'
  webContentsId: number
  sourceTabId?: number
  url?: string
  windowFeatures?: BrowserShellPagePopupWindowFeatures
}

export interface BrowserShellOpenPagePopupWindowResponse {
  opened: boolean
  windowId?: number
  error?: string
}

export interface BrowserShellPagePopupCompletedEvent {
  completionTarget: string
  popupWindowId: number
  sourceTabId?: number
  url: string
}

const PAGE_POPUP_COMPLETION_URL_PARAMS = [
  'callback_url',
  'continue_uri',
  'continue_url',
  'redirect_uri',
  'redirect_url',
  'return_to',
  'return_uri',
  'return_url',
] as const

const PAGE_POPUP_BRAND_TITLES = new Map([
  ['accounts.google.com', 'Google'],
  ['appleid.apple.com', 'Apple'],
  ['auth.openai.com', 'OpenAI'],
  ['github.com', 'GitHub'],
  ['id.atlassian.com', 'Atlassian'],
  ['linear.app', 'Linear'],
  ['login.microsoftonline.com', 'Microsoft'],
  ['slack.com', 'Slack'],
])

const PAGE_POPUP_SUFFIX_BRAND_TITLES = new Map([
  ['auth0.com', 'Auth0'],
  ['okta.com', 'Okta'],
  ['slack.com', 'Slack'],
  ['workos.com', 'WorkOS'],
])

const AUTH_POPUP_HOSTS = new Set([
  'accounts.google.com',
  'appleid.apple.com',
  'auth.openai.com',
  'github.com',
  'id.atlassian.com',
  'linear.app',
  'login.microsoftonline.com',
  'slack.com',
])

const AUTH_POPUP_HOST_SUFFIXES = [
  '.auth0.com',
  '.okta.com',
  '.slack.com',
  '.workos.com',
]

const AUTH_POPUP_PATH_RE = /(?:^|[/._-])(auth|authorize|login|oauth2?|signin|sign-in|sso|session)(?:$|[/._-]|\d)/i

function hostMatchesAuthPopupHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, '')
  return AUTH_POPUP_HOSTS.has(host) ||
    AUTH_POPUP_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

function hasOAuthSearchParams(searchParams: URLSearchParams): boolean {
  return searchParams.has('client_id') ||
    searchParams.has('redirect_uri') ||
    searchParams.has('response_type') ||
    searchParams.has('scope')
}

function titleCaseHostLabel(hostname: string): string {
  const host = hostname.toLowerCase().replace(/^www\./u, '').replace(/\.$/u, '')
  const knownTitle = PAGE_POPUP_BRAND_TITLES.get(host)
  if (knownTitle) return knownTitle
  const suffixTitle = AUTH_POPUP_HOST_SUFFIXES
    .map((suffix) => suffix.slice(1))
    .find((suffix) => host.endsWith(`.${suffix}`))
  const label = suffixTitle
    ? PAGE_POPUP_SUFFIX_BRAND_TITLES.get(suffixTitle) ?? suffixTitle.split('.')[0]
    : host.split('.').slice(-2, -1)[0] ?? host
  return label
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(' ')
}

export function pagePopupTitleForUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Sign in'
    const label = titleCaseHostLabel(parsed.hostname)
    return label ? `Sign in to ${label}` : 'Sign in'
  } catch {
    return 'Sign in'
  }
}

export function pagePopupCompletionTargetForUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    for (const param of PAGE_POPUP_COMPLETION_URL_PARAMS) {
      const value = parsed.searchParams.get(param)?.trim()
      if (!value) continue
      try {
        return new URL(value, parsed).toString()
      } catch {
        continue
      }
    }
  } catch {
    return null
  }
  return null
}

function sameOriginAndPath(current: URL, target: URL): boolean {
  return current.protocol === target.protocol &&
    current.hostname === target.hostname &&
    current.port === target.port &&
    current.pathname.replace(/\/+$/u, '') === target.pathname.replace(/\/+$/u, '')
}

function targetSearchParamsMatch(current: URL, target: URL): boolean {
  for (const [key, value] of target.searchParams.entries()) {
    if (current.searchParams.get(key) !== value) return false
  }
  return true
}

export function isPagePopupCompletionUrl(
  currentUrl: string,
  completionTarget: string | null | undefined,
): boolean {
  if (!completionTarget) return false
  try {
    const current = new URL(currentUrl)
    const target = new URL(completionTarget)
    if (!sameOriginAndPath(current, target)) return false
    if (target.hash && current.hash !== target.hash) return false
    return targetSearchParamsMatch(current, target)
  } catch {
    return false
  }
}

export function shouldOpenNavigationAsPagePopup(
  rawUrl: string,
  disposition: string,
): boolean {
  if (disposition === 'popup') return true
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false

  const hostMatches = hostMatchesAuthPopupHost(parsed.hostname)
  const pathAndHash = `${parsed.pathname}${parsed.hash}`.toLowerCase()
  const authPath = AUTH_POPUP_PATH_RE.test(pathAndHash)
  const oauthParams = hasOAuthSearchParams(parsed.searchParams)

  if (hostMatches && (authPath || oauthParams)) return true
  return authPath && oauthParams
}
