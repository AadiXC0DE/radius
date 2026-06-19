import { session, type Session } from 'electron'

import { getNativeSettingsPreferences } from '@main/features/settings/settings-preferences-store'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'
import {
  DEFAULT_NEWTAB_OVERRIDE_STATE,
  selectActiveNewtabOverride,
  type BrowserShellExtensionNewtabOverrideState,
  type BrowserShellExtensionWithManifest,
} from '@shared/browser-extensions/newtab-overrides'

type ExtensionNewtabOverrideApi = {
  getAllExtensions?: () => BrowserShellExtensionWithManifest[]
  on?: (eventName: string, listener: (...args: unknown[]) => void) => void
  removeListener?: (eventName: string, listener: (...args: unknown[]) => void) => void
}

type ExtensionNewtabOverrideSession = Session & {
  extensions?: ExtensionNewtabOverrideApi
}

function extensionApiForProfile(
  profile: BrowserShellProfileRecord,
): ExtensionNewtabOverrideApi | null {
  if (!profile.partition || !profileAllowsExtensionAccess(profile)) return null
  return (session.fromPartition(profile.partition) as ExtensionNewtabOverrideSession).extensions ?? null
}

export function resolveProfileNewtabOverride(
  profile: BrowserShellProfileRecord | null | undefined,
): BrowserShellExtensionNewtabOverrideState {
  if (!profile) return DEFAULT_NEWTAB_OVERRIDE_STATE
  if (getNativeSettingsPreferences().disableExtensionNewtabOverrides) {
    return DEFAULT_NEWTAB_OVERRIDE_STATE
  }
  const extensions = extensionApiForProfile(profile)?.getAllExtensions?.() ?? []
  return selectActiveNewtabOverride(extensions)
}

export function withProfileNewtabOverride(
  profile: BrowserShellProfileRecord | null,
): BrowserShellProfileRecord | null {
  if (!profile) return null
  return {
    ...profile,
    newtabOverride: resolveProfileNewtabOverride(profile),
  }
}

export function registerNewtabOverrideProfileRefreshHandlers(options: {
  listProfiles: () => BrowserShellProfileRecord[]
  onChanged: () => void
}): () => void {
  const cleanups: Array<() => void> = []

  for (const profile of options.listProfiles()) {
    const extensions = extensionApiForProfile(profile)
    if (!extensions?.on) continue

    const listener = () => {
      options.onChanged()
    }
    for (const eventName of ['extension-loaded', 'extension-ready', 'extension-unloaded']) {
      extensions.on(eventName, listener)
      cleanups.push(() => {
        extensions.removeListener?.(eventName, listener)
      })
    }
  }

  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}
