import type { DefaultBrowserStatus } from '@shared/default-browser/contracts'

export const DEFAULT_BROWSER_SCHEMES = ['http', 'https'] as const

export type DefaultBrowserScheme = (typeof DEFAULT_BROWSER_SCHEMES)[number]
export type DefaultBrowserProtocolStatus = Record<DefaultBrowserScheme, boolean>

export function createDefaultBrowserStatus(
  protocols: DefaultBrowserProtocolStatus,
): DefaultBrowserStatus {
  return {
    isDefault: DEFAULT_BROWSER_SCHEMES.every((scheme) => protocols[scheme]),
    canPrompt: true,
  }
}

export function selectDefaultBrowserRegistrationSchemes(
  protocols: DefaultBrowserProtocolStatus,
  platform: NodeJS.Platform = process.platform,
): readonly DefaultBrowserScheme[] {
  if (platform !== 'darwin') return DEFAULT_BROWSER_SCHEMES

  // macOS shows the same default-browser confirmation for each web scheme
  // registration call. In dev, the Electron bundle accepts the browser prompt
  // through the http registration path while https can return false silently.
  if (!protocols.http) return ['http']
  if (!protocols.https) return ['https']
  return ['http']
}
