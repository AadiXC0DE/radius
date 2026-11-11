import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { OmniboxCapableWebContents } from './renderer-omnibox-chromium-session-service'

/** A prompt-owned Chromium autocomplete source, outside the visible tab model. */
export function createRendererOmniboxAutocompleteSource(
  profile: BrowserShellProfileRecord | null,
  namespace: Pick<ElectronWebContentsNamespace, 'create'> | undefined,
): OmniboxCapableWebContents {
  if (!profile?.partition) throw new Error('The browsing profile is not available for autocomplete.')
  if (!namespace) throw new Error('The native autocomplete API is not available.')
  return namespace.create({
    url: 'about:blank',
    partition: profile.partition,
    detached: true,
    initiallyHidden: true,
    allowPopups: true,
    allowChromeHistory: profile.allowChromeHistory,
    allowChromeSettings: profile.allowChromeSettings,
    allowChromeWebUI: profile.allowChromeWebUI,
  })
}
