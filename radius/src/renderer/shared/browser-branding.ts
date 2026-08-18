import radiusLogomark from '@inspector/brand/assets/logos/logomark.png?inline'

const DEFAULT_RADIUS_BROWSER_NAME = 'Radius'

export const RADIUS_DEFAULT_BROWSER_NAME = DEFAULT_RADIUS_BROWSER_NAME
export const RADIUS_DEFAULT_BROWSER_LOGO = radiusLogomark

export type RadiusWebUiBrandingOptions = {
  browserName?: string
  browserLogo?: string
}

export function resolveRadiusWebUiBranding(
  options: RadiusWebUiBrandingOptions = {},
): Required<RadiusWebUiBrandingOptions> {
  const browserName = String(options.browserName || '').trim() || RADIUS_DEFAULT_BROWSER_NAME
  const browserLogo = String(options.browserLogo || '').trim() || RADIUS_DEFAULT_BROWSER_LOGO
  return { browserName, browserLogo }
}
