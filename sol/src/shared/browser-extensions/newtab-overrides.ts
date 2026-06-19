export type BrowserShellExtensionNewtabOverrideState = {
  active: boolean
  url: string | null
  extensionId?: string
  extensionName?: string
}

export type BrowserShellExtensionWithManifest = {
  id?: string
  name?: string
  manifest?: {
    chrome_url_overrides?: {
      newtab?: unknown
    }
  }
}

export const DEFAULT_NEWTAB_OVERRIDE_STATE: BrowserShellExtensionNewtabOverrideState = {
  active: false,
  url: null,
}

export function extensionNewtabOverrideUrl(
  extension: BrowserShellExtensionWithManifest | null | undefined,
): string | null {
  const extensionId = extension?.id?.trim()
  const rawPath = extension?.manifest?.chrome_url_overrides?.newtab
  const path = typeof rawPath === 'string' ? rawPath.trim() : ''
  if (!extensionId || !path) return null

  try {
    return new URL(path.replace(/^\/+/u, ''), `chrome-extension://${extensionId}/`).toString()
  } catch {
    return null
  }
}

export function extensionNewtabOverrideState(
  extension: BrowserShellExtensionWithManifest | null | undefined,
): BrowserShellExtensionNewtabOverrideState | null {
  const url = extensionNewtabOverrideUrl(extension)
  if (!url || !extension?.id) return null
  return {
    active: true,
    url,
    extensionId: extension.id,
    ...(extension.name ? { extensionName: extension.name } : {}),
  }
}

export function selectActiveNewtabOverride(
  extensions: readonly BrowserShellExtensionWithManifest[],
): BrowserShellExtensionNewtabOverrideState {
  for (let index = extensions.length - 1; index >= 0; index -= 1) {
    const override = extensionNewtabOverrideState(extensions[index])
    if (override) return override
  }
  return DEFAULT_NEWTAB_OVERRIDE_STATE
}
