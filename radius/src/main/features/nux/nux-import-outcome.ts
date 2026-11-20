import type {
  BrowserImportRunResult,
  BrowserImportSurface,
} from '../../../shared/profiles/contracts'

export type BrowserImportCategoryOutcome = {
  profileId: string | null
  surface: BrowserImportSurface
  /** Omitted when the source did not supply a committed count. */
  importedCount?: number
  /** Warning-detail counts are affected items, not necessarily failed items. */
  affectedCount?: number
  affectedCountIncomplete?: boolean
  warningCount: number
}

type BrowserImportReportedOutcome = {
  importedProfileIds: string[]
  importedProfileCount: number
  failedProfileCount: number
  warningCount: number
  categories: BrowserImportCategoryOutcome[]
  preservedProfileCount?: number
}

/** Non-secret facts only: never include source paths, names, or warning text. */
export type BrowserImportOutcome =
  // Optional Skip can arrive while final cleanup drains after publication.
  // Keep committed identities for the coordinator without reporting success.
  | { status: 'cancelled'; importedProfileIds?: string[] }
  | { status: 'skipped'; reason: 'no-profiles' | 'no-selection' }
  | (BrowserImportReportedOutcome & { status: 'completed' | 'partial' })
  | (Partial<BrowserImportReportedOutcome> & {
      status: 'failed'
      reason: 'import-failed' | 'unexpected-error' | 'setup-failed'
    })

function validCount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
}

export function browserImportOutcomeFromRun(
  result: BrowserImportRunResult,
  selectedProfileCount: number,
  additionalWarningCount = 0,
): Exclude<BrowserImportOutcome, { status: 'cancelled' | 'skipped' }> {
  const importedProfileIds: string[] = []
  const categories: BrowserImportCategoryOutcome[] = []
  let profileWarningCount = 0
  for (const entry of result.profiles) {
    const profileId = entry.summary.success ? entry.profile?.id ?? null : null
    const committed = profileId !== null
    if (profileId) importedProfileIds.push(profileId)
    const details = entry.summary.warningDetails ?? []
    profileWarningCount += Math.max(entry.summary.warnings.length, details.length)
    const surfaces = new Set<BrowserImportSurface>([
      ...Object.keys(entry.summary.counts ?? {}) as BrowserImportSurface[],
      ...Object.keys(entry.summary.stores ?? {}).filter(
        (surface) => entry.summary.stores?.[surface as BrowserImportSurface] === true,
      ) as BrowserImportSurface[],
      ...details.flatMap((detail) => detail.surface ? [detail.surface] : []),
    ])
    for (const surface of surfaces) {
      const importedCount = entry.summary.counts?.[surface]
      const warnings = details.filter((detail) => detail.surface === surface)
      const countedWarnings = warnings.filter((detail) => validCount(detail.count))
      categories.push({
        profileId,
        surface,
        ...(committed && validCount(importedCount) ? { importedCount } : {}),
        ...(countedWarnings.length > 0 ? {
          affectedCount: countedWarnings.reduce((sum, detail) => sum + (detail.count ?? 0), 0),
        } : {}),
        ...(countedWarnings.length < warnings.length ? { affectedCountIncomplete: true } : {}),
        warningCount: warnings.length,
      })
    }
  }
  // Top-level warnings/details repeat per-profile facts. Do not double count them.
  const warningCount = Math.max(
    result.warnings.length, result.warningDetails?.length ?? 0, profileWarningCount,
  ) + additionalWarningCount
  const importedProfileCount = importedProfileIds.length
  const failedProfileCount = Math.max(selectedProfileCount, result.profiles.length) - importedProfileCount
  const facts = { importedProfileIds, importedProfileCount, failedProfileCount, warningCount, categories }
  if (importedProfileCount === 0) {
    return { ...facts, status: 'failed', reason: 'import-failed' }
  }
  return {
    ...facts,
    status: failedProfileCount > 0 || warningCount > 0 ? 'partial' : 'completed',
  }
}

export type NuxImportDecision = 'continue' | 'choose-source'

export function canAdvanceNuxImport(outcome: BrowserImportOutcome, decision?: NuxImportDecision): boolean {
  switch (outcome.status) {
    case 'completed':
    case 'skipped':
      return true
    case 'cancelled':
    case 'partial':
    case 'failed':
      return decision === 'continue'
  }
}

const IMPORT_SURFACE_LABELS: Record<BrowserImportSurface, string> = {
  tabs: 'Tabs', tabGroups: 'Tab groups', bookmarks: 'Bookmarks', history: 'History',
  cookies: 'Cookies', passwords: 'Passwords', creditCards: 'Credit cards', autofill: 'Autofill',
  preferences: 'Preferences', siteStorage: 'Site storage', favicons: 'Favicons',
  downloadHistory: 'Downloads', extensions: 'Extensions',
}

/** Fixed at one row per known surface, independent of the number of profiles. */
function categorySummaryLines(categories: BrowserImportCategoryOutcome[]): string[] {
  const totals = new Map<BrowserImportSurface, {
    imported: bigint; knownImported: boolean; unknownImported: boolean
    affected: bigint; knownAffected: boolean; unknownAffected: boolean
  }>()
  for (const category of categories) {
    if (!Object.hasOwn(IMPORT_SURFACE_LABELS, category.surface)) continue
    const total = totals.get(category.surface) ?? {
      imported: 0n, knownImported: false, unknownImported: false,
      affected: 0n, knownAffected: false, unknownAffected: false,
    }
    if (validCount(category.importedCount)) {
      total.imported += BigInt(category.importedCount)
      total.knownImported = true
    } else total.unknownImported = true
    if (validCount(category.affectedCount)) {
      total.affected += BigInt(category.affectedCount)
      total.knownAffected = true
    }
    total.unknownAffected ||= category.affectedCountIncomplete === true
      || (category.warningCount > 0 && !validCount(category.affectedCount))
    totals.set(category.surface, total)
  }
  return (Object.entries(IMPORT_SURFACE_LABELS) as Array<[BrowserImportSurface, string]>).flatMap(([surface, label]) => {
    const total = totals.get(surface)
    if (!total) return []
    const imported = !total.knownImported ? 'imported count unavailable'
      : total.unknownImported ? `${total.imported} reported imported; total unavailable` : `${total.imported} imported`
    const affected = total.knownAffected ? `; ${total.affected} reported affected by warnings` : ''
    const unknownAffected = total.unknownAffected ? '; affected total unavailable' : ''
    return [`${label}: ${imported}${affected}${unknownAffected}.`]
  })
}

export function nuxImportResultMessage(outcome: BrowserImportOutcome, context: 'onboarding' | 'settings' = 'onboarding'): { message: string; detail: string } {
  if (outcome.status === 'cancelled') {
    return { message: 'Browser import cancelled', detail: 'This attempt was cancelled before importing. Previously imported data is kept. Choose a source or continue setup with the current data.' }
  }
  if (outcome.status === 'skipped') {
    return { message: 'Browser import skipped', detail: 'No browser data was selected for import.' }
  }
  const message = outcome.status === 'completed' ? 'Browser import completed'
    : outcome.status === 'partial' ? 'Browser import partially completed' : 'Browser import failed'
  const lines: string[] = []
  if (outcome.importedProfileCount !== undefined) lines.push(`${outcome.importedProfileCount} profiles imported.`)
  if (outcome.failedProfileCount !== undefined) lines.push(`${outcome.failedProfileCount} profiles could not be imported.`)
  if (outcome.preservedProfileCount) lines.push(`${outcome.preservedProfileCount} existing profiles kept because replacement was incomplete.`)
  lines.push(...categorySummaryLines(outcome.categories ?? []))
  if (outcome.warningCount) lines.push(`${outcome.warningCount} import warnings reported.`)
  if (outcome.status === 'failed' && outcome.reason === 'unexpected-error') {
    lines.push('The import did not finish normally. Any data already imported is kept; completion counts are unavailable.')
  }
  if (outcome.status === 'failed' && outcome.reason === 'setup-failed') {
    lines.push('The import returned these results, but Radius could not finish preparing the imported profiles for setup.')
  }
  if (outcome.status !== 'completed') lines.push(context === 'settings'
    ? 'You can try another import from Settings. Imported data is kept.'
    : 'Choose a source to review another import, or explicitly continue setup with the current data. Imported data is kept.')
  return { message, detail: lines.join('\n') }
}
