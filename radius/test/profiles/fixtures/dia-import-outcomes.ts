import type { BrowserImportProfileResult, BrowserImportRunResult } from '../../../src/shared/profiles/contracts'

// The production discovery note is informational, not a failed read/write.
// Synthetic counts match the reported shape; no real browser data is accessed.
export const DIA_COMPATIBILITY_NOTE = 'dia_compatibility: Dia support uses Chromium-compatible profile detection and may need path updates as Dia evolves.'

export function diaOutcomeFixture(mode: 'success' | 'cookie-warning' | 'unknown-warning' | 'failed-profile' | 'empty' = 'success'): BrowserImportRunResult {
  const profiles: BrowserImportProfileResult[] = Array.from({ length: 5 }, (_, i) => ({
    sourceBrowser: 'dia', sourceProfilePath: `/synthetic/dia/profile-${i}`,
    profile: { id: `dia-${i}`, name: 'Synthetic profile', avatar: '', partition: `persist:fixture-${i}`, createdAtMs: 1 },
    summary: {
      success: true, status: 'partial', imported: i === 0 && mode !== 'empty' ? ['tabs', 'tabGroups', 'cookies', 'passwords'] : [],
      warnings: [DIA_COMPATIBILITY_NOTE],
      stores: { tabs: true, tabGroups: true, passwords: true, cookies: true, creditCards: true },
      counts: i === 0 && mode !== 'empty' ? { tabs: 47, tabGroups: 7, passwords: 78, cookies: 5841,
        bookmarks: 5, history: 10, autofill: 10, preferences: 15, favicons: 10, downloadHistory: 151, extensions: 3 } : {},
    },
  }))
  if (mode === 'cookie-warning') {
    // Exact ChromiumDestinationWriter + importBrowserSecretsToProfile +
    // orchestrator messages: three diagnostic strings describe one affected item.
    profiles[0].summary.warnings.push('Some sign-ins were rejected by the browser.', 'Cookie import skipped 1 entries.',
      'Some website sign-ins could not be verified. You may need to sign in again on those sites.')
    profiles[0].summary.warningDetails = [{ surface: 'cookies', count: 1, reason: 'Entries were duplicates, unreadable, or rejected by the destination.' }]
  }
  if (mode === 'unknown-warning') profiles[0].summary.warnings.push('Synthetic unclassified import diagnostic')
  if (mode === 'failed-profile') {
    profiles[4].profile = null
    profiles[4].summary.success = false
    profiles[4].summary.status = 'failed'
    profiles[4].summary.warnings.push('The selected profile could not be read.')
  }
  return { profiles, warnings: profiles.flatMap(p => p.summary.warnings),
    warningDetails: profiles.flatMap(p => p.summary.warningDetails ?? []) }
}
