export const CONTENT_BLOCKING_GET_SITE_STATE_CHANNEL =
  'browser-shell:content-blocking:get-site-state'
export const CONTENT_BLOCKING_SET_SITE_ENABLED_CHANNEL =
  'browser-shell:content-blocking:set-site-enabled'

export type BrowserShellContentBlockingSiteRequest = {
  url: string
}

export type BrowserShellContentBlockingSetSiteEnabledRequest =
  BrowserShellContentBlockingSiteRequest & {
    enabled: boolean
  }

export type BrowserShellContentBlockingCategoryPreferences = {
  enabled: boolean
  ads: boolean
  trackers: boolean
  cookieBanners: boolean
}

export type BrowserShellContentBlockingSiteState = {
  url: string
  host: string
  enabled: boolean
  globalEnabled: boolean
  defaultEnabled: boolean
  effectiveEnabled: boolean
  categoryPreferences: BrowserShellContentBlockingCategoryPreferences
  source: 'default' | 'site-exception' | 'unsupported-url'
}
