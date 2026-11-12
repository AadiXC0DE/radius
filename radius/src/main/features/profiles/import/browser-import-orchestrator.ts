import { observeOperation } from '@main/lib/observability/operation'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { session } from 'electron'

import type {
  BrowserImportProfileResult,
  BrowserImportRunInput,
  BrowserImportRunResult,
  BrowserImportSource,
  BrowserImportSurface,
  BrowserImportWarningDetail,
  BrowserShellProfileImportStores,
  BrowserShellProfileImportSummary,
  BrowserShellProfileRecord,
  ImportBrowserProfileInput,
} from '@shared/profiles/contracts'

import { getChromiumCookiePathForProfile } from './browser-import-discovery'
import {
  importBrowserProfile,
  prepareProfileBuiltIns,
  waitForImportedStartupTabs,
} from './create-or-import-profile'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { registerDownloadsForSession } from '@main/features/downloads/session'
import {
  importBrowserSecretsToProfile,
  importCookiesToProfile,
} from './browser-secret-import'
import { importBrowserExtensionsToProfile } from './browser-extension-import'
import { importSafariArchiveToProfile } from './safari-archive-import'
import {
  captureBrowserImportFailure,
  captureBrowserImportStage,
  type BrowserImportTelemetryStage,
} from '@main/lib/observability/browser-import-sentry-adapter'

const IMPORT_PROFILE_STAGE_YIELD_MS = 16

function waitForImportProfileStageYield(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, IMPORT_PROFILE_STAGE_YIELD_MS)
  })
}

function defaultImportOptions(input: ImportBrowserProfileInput): BrowserShellProfileImportStores {
  if (input.sourceBrowser === 'safari') {
    return {
      tabs: false,
      tabGroups: false,
      history: true,
      bookmarks: true,
      cookies: false,
      passwords: true,
      creditCards: false,
      autofill: false,
      preferences: false,
      siteStorage: false,
      favicons: false,
      downloadHistory: false,
      extensions: false,
      ...input.importOptions,
    }
  }

  return {
    tabs: true,
    tabGroups: true,
    history: true,
    bookmarks: true,
    cookies: false,
    passwords: false,
    creditCards: false,
    autofill: true,
    preferences: true,
    // Copying live Chromium LevelDB stores is noisy and brittle across browser builds.
    siteStorage: false,
    favicons: true,
    downloadHistory: true,
    extensions: true,
    ...input.importOptions,
  }
}

function isChromiumSource(source: BrowserImportSource): source is Extract<BrowserImportSource, 'arc' | 'dia' | 'chrome' | 'brave'> {
  return source === 'arc' || source === 'dia' || source === 'chrome' || source === 'brave'
}

function sensitiveImportPaths(input: ImportBrowserProfileInput): string[] {
  return [input.sourceProfilePath, input.sourceUserDataPath]
    .filter((path): path is string => typeof path === 'string' && path.length > 0)
}

function buildInitialSummary(
  input: ImportBrowserProfileInput,
  options: BrowserShellProfileImportStores,
): BrowserShellProfileImportSummary {
  return {
    success: false,
    sourceBrowser: input.sourceBrowser,
    sourceProfileName: input.sourceProfileName,
    sourceWorkspaceName: input.sourceWorkspaceName,
    sourcePath: input.sourceProfilePath,
    importedAtMs: Date.now(),
    imported: [],
    warnings: [],
    warningDetails: [],
    stores: options,
    counts: {},
  }
}

function sourceWarningFields(
  summary: BrowserShellProfileImportSummary,
): Pick<BrowserImportWarningDetail, 'sourceBrowser' | 'sourceProfileName' | 'sourceWorkspaceName'> {
  return {
    sourceBrowser: summary.sourceBrowser,
    sourceProfileName: summary.sourceProfileName,
    sourceWorkspaceName: summary.sourceWorkspaceName,
  }
}

function addImportWarningDetail(
  summary: BrowserShellProfileImportSummary,
  detail: Omit<BrowserImportWarningDetail, 'sourceBrowser' | 'sourceProfileName' | 'sourceWorkspaceName'>,
  fallbackWarning: string,
): void {
  summary.warningDetails = [
    ...(summary.warningDetails ?? []),
    {
      ...sourceWarningFields(summary),
      ...detail,
    },
  ]
  summary.warnings.push(fallbackWarning)
}

function mergeSecretWarningDetails(
  summary: BrowserShellProfileImportSummary,
  details: readonly BrowserImportWarningDetail[] | undefined,
): void {
  if (!details?.length) return
  summary.warningDetails = [
    ...(summary.warningDetails ?? []),
    ...details.map((detail) => ({
      ...sourceWarningFields(summary),
      ...detail,
    })),
  ]
}

function mergeElectronImportSummary(
  summary: BrowserShellProfileImportSummary,
  profile: BrowserShellProfileRecord,
): BrowserShellProfileImportSummary {
  const importSummary = profile.importSummary
  if (!importSummary) return summary
  return {
    ...summary,
    targetPath: importSummary.targetPath ?? summary.targetPath,
    imported: [...new Set([...summary.imported, ...importSummary.imported])],
    warnings: [...summary.warnings, ...importSummary.warnings],
    stores: {
      ...summary.stores,
      ...importSummary.stores,
      cookies: summary.stores?.cookies,
      passwords: summary.stores?.passwords,
      creditCards: summary.stores?.creditCards,
    },
  }
}

async function importCookies(
  input: ImportBrowserProfileInput,
  profile: BrowserShellProfileRecord,
  summary: BrowserShellProfileImportSummary,
): Promise<void> {
  if (!summary.stores?.cookies) return

  let cookieDbPath: string | null = null
  if (isChromiumSource(input.sourceBrowser)) {
    cookieDbPath = getChromiumCookiePathForProfile(input.sourceProfilePath)
  } else if (input.sourceBrowser === 'firefox') {
    const candidate = join(input.sourceProfilePath, 'cookies.sqlite')
    cookieDbPath = existsSync(candidate) ? candidate : null
  } else if (input.sourceBrowser === 'safari') {
    cookieDbPath = input.sourceUserDataPath ?? input.sourceProfilePath
  }

  if (!cookieDbPath) {
    summary.warnings.push('Cookie database was not found for this browser profile.')
    summary.counts = { ...summary.counts, cookies: 0 }
    return
  }

  const result = await importCookiesToProfile({
    sourceBrowser: input.sourceBrowser,
    sourceProfilePath: input.sourceProfilePath,
    cookieDbPath,
    profile,
  })

  if (result.importedCount > 0) summary.imported.push('cookies')
  summary.counts = { ...summary.counts, cookies: result.importedCount }
  summary.warnings.push(...result.warnings)
  if (result.skippedCount > 0) {
    addImportWarningDetail(
      summary,
      {
        surface: 'cookies',
        count: result.skippedCount,
        reason: 'Chromium rejected them or they were malformed',
      },
      `Cookie import skipped ${result.skippedCount} entries because Chromium rejected them or they were malformed.`,
    )
  }
}

async function importBrowserSecrets(
  input: ImportBrowserProfileInput,
  profile: BrowserShellProfileRecord,
  summary: BrowserShellProfileImportSummary,
): Promise<void> {
  if (!summary.stores?.cookies && !summary.stores?.passwords && !summary.stores?.creditCards) return

  if (input.sourceBrowser === 'firefox') {
    await importCookies(input, profile, summary)
    if (summary.stores?.passwords) {
      summary.counts = { ...summary.counts, passwords: 0 }
      summary.warnings.push('Firefox password import requires NSS/key4.db support and is reported as skipped in this build.')
    }
    return
  }

  const result = await importBrowserSecretsToProfile({
    sourceBrowser: input.sourceBrowser,
    sourceProfilePath: input.sourceProfilePath,
    profile,
    stores: {
      cookies: summary.stores?.cookies,
      passwords: summary.stores?.passwords,
      creditCards: summary.stores?.creditCards,
    },
    allowKeychainPrompt: true,
    conflictPolicy: 'skip',
  })

  summary.imported = [...new Set([...summary.imported, ...result.imported])]
  summary.counts = { ...summary.counts, ...result.counts }
  summary.warnings.push(...result.warnings)
  mergeSecretWarningDetails(summary, result.warningDetails)
  const hasCookieWarningDetail = result.warningDetails?.some((detail) => detail.surface === 'cookies') ?? false
  const hasPasswordWarningDetail = result.warningDetails?.some((detail) => detail.surface === 'passwords') ?? false
  const hasCreditCardWarningDetail = result.warningDetails?.some((detail) => detail.surface === 'creditCards') ?? false
  if ((result.skipped.cookies ?? 0) > 0) {
    if (hasCookieWarningDetail) {
      summary.warnings.push(`Cookie import skipped ${result.skipped.cookies} entries.`)
    } else {
      addImportWarningDetail(
        summary,
        {
          surface: 'cookies',
          count: result.skipped.cookies,
          reason: 'skipped by the browser import API',
        },
        `Cookie import skipped ${result.skipped.cookies} entries.`,
      )
    }
  }
  if ((result.skipped.passwords ?? 0) > 0) {
    if (hasPasswordWarningDetail) {
      summary.warnings.push(`Password import skipped ${result.skipped.passwords} entries.`)
    } else {
      addImportWarningDetail(
        summary,
        {
          surface: 'passwords',
          count: result.skipped.passwords,
          reason: 'skipped by the browser import API',
        },
        `Password import skipped ${result.skipped.passwords} entries.`,
      )
    }
  }
  if ((result.skipped.creditCards ?? 0) > 0) {
    if (hasCreditCardWarningDetail) {
      summary.warnings.push(`Credit card import skipped ${result.skipped.creditCards} entries.`)
    } else {
      addImportWarningDetail(
        summary,
        {
          surface: 'creditCards',
          count: result.skipped.creditCards,
          reason: 'destination autofill-card writer is unavailable',
        },
        `Credit card import skipped ${result.skipped.creditCards} entries.`,
      )
    }
  }
}

async function importSafariArchive(
  input: ImportBrowserProfileInput,
  profile: BrowserShellProfileRecord,
  summary: BrowserShellProfileImportSummary,
): Promise<void> {
  if (input.sourceBrowser !== 'safari') return

  const stores = summary.stores ?? {}

  captureBrowserImportStage(input.sourceBrowser, 'archive-import', stores)
  let result: Awaited<ReturnType<typeof importSafariArchiveToProfile>>
  try {
    result = await importSafariArchiveToProfile({
      archivePath: input.sourceProfilePath,
      profile,
      stores,
    })
  } catch (error) {
    captureBrowserImportFailure(input.sourceBrowser, 'archive-import', stores, error, {
      sensitivePaths: sensitiveImportPaths(input),
    })
    throw error
  }

  summary.imported = [...new Set([...summary.imported, ...result.imported])]
  summary.counts = { ...summary.counts, ...result.counts }
  summary.warnings.push(...result.warnings)

  captureBrowserImportStage(input.sourceBrowser, 'cookies-import', stores)
  try {
    await importCookies(input, profile, summary)
  } catch (error) {
    captureBrowserImportFailure(input.sourceBrowser, 'cookies-import', stores, error, {
      sensitivePaths: sensitiveImportPaths(input),
    })
    throw error
  }
}

async function importBrowserExtensions(
  input: ImportBrowserProfileInput,
  profile: BrowserShellProfileRecord,
  summary: BrowserShellProfileImportSummary,
): Promise<void> {
  if (summary.stores?.extensions !== true) return
  if (!isChromiumSource(input.sourceBrowser)) return

  const result = await importBrowserExtensionsToProfile({
    sourceBrowser: input.sourceBrowser,
    sourceProfilePath: input.sourceProfilePath,
    profile,
  })

  summary.counts = { ...summary.counts, extensions: result.importedCount }
  if (result.importedCount > 0) summary.imported.push('extensions')
  summary.warnings.push(...result.warnings)
  if (result.skippedCount > 0) {
    addImportWarningDetail(
      summary,
      {
        surface: 'extensions',
        count: result.skippedCount,
        reason: 'extension load failed',
      },
      `Extension import skipped ${result.skippedCount} extension${result.skippedCount === 1 ? '' : 's'}.`,
    )
  }
}

export function runSingleBrowserImport(input: ImportBrowserProfileInput): Promise<BrowserImportProfileResult> {
  return observeOperation('browser.import', () => runSingleBrowserImportImpl(input), {}, {
    isSuccess: result => result.profile !== null,
  })
}

async function runSingleBrowserImportImpl(input: ImportBrowserProfileInput): Promise<BrowserImportProfileResult> {
  const options = defaultImportOptions(input)
  const summary = buildInitialSummary(input, options)
  let importStage: BrowserImportTelemetryStage = 'profile-create'

  const electronImportOptions: BrowserShellProfileImportStores = {
    ...options,
    // Secrets are imported after profile creation through Electron's profile-data
    // import API so they are converted and re-encrypted for Radius's profile.
    cookies: false,
    passwords: false,
    creditCards: false,
    extensions: false,
  }

  try {
    captureBrowserImportStage(input.sourceBrowser, importStage, options)
    const profile = importBrowserProfile({
      ...input,
      importOptions: electronImportOptions,
    })
    importStage = 'startup-tabs'
    captureBrowserImportStage(input.sourceBrowser, importStage, options)
    await waitForImportedStartupTabs(profile.id)
    importStage = 'profile-built-ins'
    captureBrowserImportStage(input.sourceBrowser, importStage, options)
    await prepareProfileBuiltIns(profile)
    const mergedSummary = mergeElectronImportSummary(summary, profile)

    if (input.sourceBrowser === 'safari') {
      importStage = 'archive-import'
      await importSafariArchive(input, profile, mergedSummary)
    } else {
      const importsSecrets = mergedSummary.stores?.cookies === true ||
        mergedSummary.stores?.passwords === true ||
        mergedSummary.stores?.creditCards === true
      if (importsSecrets) {
        importStage = 'secrets-import'
        captureBrowserImportStage(input.sourceBrowser, importStage, options)
      }
      await importBrowserSecrets(input, profile, mergedSummary)
    }
    if (mergedSummary.stores?.extensions === true && isChromiumSource(input.sourceBrowser)) {
      importStage = 'extensions-import'
      captureBrowserImportStage(input.sourceBrowser, importStage, options)
    }
    await importBrowserExtensions(input, profile, mergedSummary)

    if (!isChromiumSource(input.sourceBrowser) && input.sourceBrowser !== 'safari') {
      const unsupported = ['tabs', 'tabGroups', 'bookmarks', 'history'].filter(
        (surface) => options[surface as keyof BrowserShellProfileImportStores] === true,
      )
      if (unsupported.length > 0) {
        mergedSummary.warnings.push(
          `${input.sourceBrowser} ${unsupported.join(', ')} import needs a converter and was skipped in this build.`,
        )
      }
    }

    const importedSurfaces: BrowserImportSurface[] = []
    if ((mergedSummary.counts?.cookies ?? 0) > 0) importedSurfaces.push('cookies')
    if ((mergedSummary.counts?.passwords ?? 0) > 0) importedSurfaces.push('passwords')
    if ((mergedSummary.counts?.creditCards ?? 0) > 0) importedSurfaces.push('creditCards')
    if ((mergedSummary.counts?.bookmarks ?? 0) > 0) importedSurfaces.push('bookmarks')
    if ((mergedSummary.counts?.history ?? 0) > 0) importedSurfaces.push('history')
    if ((mergedSummary.counts?.extensions ?? 0) > 0) importedSurfaces.push('extensions')
    if (mergedSummary.stores?.downloadHistory === true) importedSurfaces.push('downloadHistory')
    if (input.pendingImportedTabsSnapshot?.tabs.length) {
      importedSurfaces.push('tabs')
      mergedSummary.counts = {
        ...mergedSummary.counts,
        tabs: input.pendingImportedTabsSnapshot.tabs.length,
      }
      if (input.pendingImportedTabsSnapshot.groups.length) {
        importedSurfaces.push('tabGroups')
        mergedSummary.counts = {
          ...mergedSummary.counts,
          tabGroups: input.pendingImportedTabsSnapshot.groups.length,
        }
      }
    }
    mergedSummary.imported = [...new Set([...mergedSummary.imported, ...importedSurfaces])]
    mergedSummary.success = true
    importStage = 'profile-persist'
    captureBrowserImportStage(input.sourceBrowser, importStage, options)
    const persistedProfile = getProfileRegistry().upsertProfile({
      ...profile,
      importSummary: mergedSummary,
    })
    registerDownloadsForSession(session.fromPartition(persistedProfile.partition), persistedProfile)
    captureBrowserImportStage(input.sourceBrowser, 'complete', options, {
      importedSurfaces: mergedSummary.imported.slice().sort().join(',') || 'none',
      warningCount: mergedSummary.warnings.length,
    })

    return {
      sourceBrowser: input.sourceBrowser,
      sourceProfilePath: input.sourceProfilePath,
      profile: persistedProfile,
      summary: mergedSummary,
    }
  } catch (error) {
    captureBrowserImportFailure(input.sourceBrowser, importStage, options, error, {
      sensitivePaths: sensitiveImportPaths(input),
    })
    summary.warnings.push(error instanceof Error ? error.message : String(error))
    return {
      sourceBrowser: input.sourceBrowser,
      sourceProfilePath: input.sourceProfilePath,
      profile: null,
      summary,
    }
  }
}

export async function runBrowserImport(input: BrowserImportRunInput): Promise<BrowserImportRunResult> {
  const profiles: BrowserImportProfileResult[] = []
  for (const profileInput of input.profiles) {
    await waitForImportProfileStageYield()
    profiles.push(await runSingleBrowserImport(profileInput))
    await waitForImportProfileStageYield()
  }
  return {
    profiles,
    warnings: profiles.flatMap((profile) => profile.summary.warnings),
    warningDetails: profiles.flatMap((profile) => profile.summary.warningDetails ?? []),
  }
}
