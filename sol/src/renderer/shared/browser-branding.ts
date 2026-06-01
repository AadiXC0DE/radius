const DEFAULT_SOL_BROWSER_NAME = 'Sol'
const SOL_WEBUI_LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24.0814" fill="none">' +
  '<rect width="24" height="24.0814" fill="white"/>' +
  '<path d="M9.7627 0.366211C14.9523 0.366211 19.1592 4.5731 19.1592 9.7627C19.1592 14.9523 14.9523 19.1592 9.7627 19.1592C4.5731 19.1592 0.366211 14.9523 0.366211 9.7627C0.36622 4.5731 4.5731 0.36622 9.7627 0.366211Z" fill="black" stroke="black" stroke-width="0.732203"/>' +
  '<path d="M9.56836 12.0935C8.93629 10.5392 10.4882 8.99103 12.041 9.62674L20.5361 13.1062C22.0298 13.718 22.1231 15.7977 20.6904 16.5408L18.2998 17.7801C18.0127 17.9289 17.7795 18.1641 17.6318 18.4519L16.4609 20.7332C15.7214 22.1746 13.6308 22.0825 13.0205 20.5818L9.56836 12.0935Z" fill="white" stroke="black" stroke-width="0.732203"/>' +
  '</svg>'

export const SOL_DEFAULT_BROWSER_NAME = DEFAULT_SOL_BROWSER_NAME
export const SOL_DEFAULT_BROWSER_LOGO =
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SOL_WEBUI_LOGO_SVG)}`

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
