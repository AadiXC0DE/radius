import solLogomark from '../../../../packages/brand/src/assets/logos/logomark.png?inline'

const DEFAULT_SOL_BROWSER_NAME = 'Sol'

export const SOL_DEFAULT_BROWSER_NAME = DEFAULT_SOL_BROWSER_NAME
export const SOL_DEFAULT_BROWSER_LOGO = solLogomark

export type SolWebUiBrandingOptions = {
  browserName?: string
  browserLogo?: string
}

export function resolveSolWebUiBranding(
  options: SolWebUiBrandingOptions = {},
): Required<SolWebUiBrandingOptions> {
  const browserName = String(options.browserName || '').trim() || SOL_DEFAULT_BROWSER_NAME
  const browserLogo = String(options.browserLogo || '').trim() || SOL_DEFAULT_BROWSER_LOGO
  return { browserName, browserLogo }
}
