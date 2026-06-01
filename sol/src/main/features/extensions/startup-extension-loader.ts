import { existsSync, statSync } from 'fs'
import { session, type Session } from 'electron'

import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'

import { resolveStartupExtensionPaths } from './startup-extension-paths'

type ExtensionLoadApi = {
  loadExtension?: (
    extensionPath: string,
    options?: { allowFileAccess?: boolean },
  ) => Promise<{ id?: string; name?: string } | undefined>
}

type ExtensionLoadSession = Session & {
  extensions?: ExtensionLoadApi
}

export interface StartupExtensionLoadResult {
  profileId: string
  path: string
  loaded: boolean
  extensionId?: string
  extensionName?: string
  error?: string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function canLoadExtensionPath(extensionPath: string): string | null {
  try {
    if (!existsSync(extensionPath)) return 'path does not exist'
    if (!statSync(extensionPath).isDirectory()) return 'path is not a directory'
    return null
  } catch (error) {
    return errorMessage(error)
  }
}

export async function loadStartupExtensionsForProfiles(
  profiles: BrowserShellProfileRecord[],
): Promise<StartupExtensionLoadResult[]> {
  const extensionPaths = resolveStartupExtensionPaths()
  if (extensionPaths.length === 0 || profiles.length === 0) return []

  const results: StartupExtensionLoadResult[] = []

  for (const profile of profiles) {
    if (!profileAllowsExtensionAccess(profile)) continue
    const browserSession = session.fromPartition(profile.partition) as ExtensionLoadSession
    const extensions = browserSession.extensions

    for (const extensionPath of extensionPaths) {
      const pathError = canLoadExtensionPath(extensionPath)
      if (pathError) {
        results.push({
          profileId: profile.id,
          path: extensionPath,
          loaded: false,
          error: pathError,
        })
        continue
      }

      if (!extensions?.loadExtension) {
        results.push({
          profileId: profile.id,
          path: extensionPath,
          loaded: false,
          error: 'session.extensions.loadExtension is unavailable',
        })
        continue
      }

      try {
        const extension = await extensions.loadExtension(extensionPath, {
          allowFileAccess: true,
        })
        results.push({
          profileId: profile.id,
          path: extensionPath,
          loaded: true,
          ...(extension?.id ? { extensionId: extension.id } : {}),
          ...(extension?.name ? { extensionName: extension.name } : {}),
        })
      } catch (error) {
        results.push({
          profileId: profile.id,
          path: extensionPath,
          loaded: false,
          error: errorMessage(error),
        })
      }
    }
  }

  for (const result of results) {
    if (result.loaded) {
      console.info('[browser-shell:extensions] loaded startup extension', {
        profileId: result.profileId,
        path: result.path,
        extensionId: result.extensionId,
        extensionName: result.extensionName,
      })
    } else {
      console.warn('[browser-shell:extensions] startup extension load failed', {
        profileId: result.profileId,
        path: result.path,
        error: result.error,
      })
    }
  }

  return results
}
