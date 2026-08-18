import { cp, mkdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import {
  app,
  session,
  type Extension,
  type Extensions,
  type Session,
} from 'electron'
import {
  discoverChromiumExtensions,
  type ChromiumExtensionInstallation,
} from '@inspector/profile-extractor'

import type {
  BrowserImportSource,
  BrowserShellProfileRecord,
} from '@shared/profiles/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'
import {
  loadExtensionIntoSession,
  persistExtensionPathForProfile,
} from '@main/features/browser-extensions/extensions'

type ExtensionSession = Session & {
  extensions?: Extensions & {
    setActionPinned?: (extensionId: string, pinned: boolean) => boolean
  }
}

export type BrowserExtensionImportResult = {
  importedCount: number
  skippedCount: number
  warnings: string[]
}

function isChromiumExtensionImportSource(source: BrowserImportSource): boolean {
  return source === 'arc' || source === 'dia' || source === 'chrome' || source === 'brave'
}

function importedExtensionPath(
  profileId: string,
  installation: ChromiumExtensionInstallation,
): string {
  return resolve(
    app.getPath('userData'),
    'extensions',
    'imported',
    profileId,
    installation.id,
    installation.versionDirectory,
  )
}

async function copyExtensionForImport(
  profileId: string,
  installation: ChromiumExtensionInstallation,
): Promise<string> {
  const destination = importedExtensionPath(profileId, installation)
  await rm(destination, { recursive: true, force: true })
  await mkdir(dirname(destination), { recursive: true })
  await cp(installation.path, destination, { recursive: true })
  return destination
}

function serializeExtensionLabel(installation: ChromiumExtensionInstallation): string {
  return installation.name
    ? `${installation.name} (${installation.id})`
    : installation.id
}

function pinImportedExtensionAction(
  extensions: NonNullable<ExtensionSession['extensions']>,
  extension: Extension,
  pinned: boolean,
): void {
  try {
    extensions.setActionPinned?.(extension.id, pinned)
  } catch (error) {
    console.warn('[browser-shell:extensions] failed to pin imported extension action', {
      extensionId: extension.id,
      pinned,
      error,
    })
  }
}

export async function importBrowserExtensionsToProfile(options: {
  sourceBrowser: BrowserImportSource
  sourceProfilePath: string
  profile: BrowserShellProfileRecord
}): Promise<BrowserExtensionImportResult> {
  if (!isChromiumExtensionImportSource(options.sourceBrowser)) {
    return { importedCount: 0, skippedCount: 0, warnings: [] }
  }

  if (!profileAllowsExtensionAccess(options.profile)) {
    return {
      importedCount: 0,
      skippedCount: 0,
      warnings: ['Extension import skipped because extensions are disabled for this profile.'],
    }
  }

  const installations = discoverChromiumExtensions(options.sourceProfilePath)
  if (installations.length === 0) {
    return { importedCount: 0, skippedCount: 0, warnings: [] }
  }

  const ses = session.fromPartition(options.profile.partition) as ExtensionSession
  if (!ses.extensions) {
    return {
      importedCount: 0,
      skippedCount: installations.length,
      warnings: ['Extension import skipped because this Electron build does not expose session.extensions.'],
    }
  }

  let importedCount = 0
  let skippedCount = 0
  const warnings: string[] = []

  for (const installation of installations) {
    try {
      const destination = await copyExtensionForImport(options.profile.id, installation)
      const existing: Extension | undefined = ses.extensions.getExtension(installation.id)
      const extension = existing ?? await loadExtensionIntoSession(options.profile.id, ses, {
        path: destination,
        allowFileAccess: true,
      })

      if (existing) {
        persistExtensionPathForProfile(options.profile.id, destination)
      }
      // Mirror the source browser's toolbar pinning. Profiles without recorded
      // pinning state fall back to pinned so imported extensions stay reachable
      // (Radius has no unpinned-extensions overflow menu).
      pinImportedExtensionAction(ses.extensions, extension, installation.pinnedInSource ?? true)
      if (extension.id !== installation.id) {
        warnings.push(
          `Imported ${serializeExtensionLabel(installation)} with generated extension id ${extension.id}.`,
        )
      }
      importedCount += 1
    } catch (error) {
      skippedCount += 1
      warnings.push(
        `Extension import skipped ${serializeExtensionLabel(installation)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }

  return { importedCount, skippedCount, warnings }
}
