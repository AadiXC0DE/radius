import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { readChromiumSession, readDiaSession, chromiumSessionForImport, readFirefoxSession, firefoxTabsForRadius, parseArcPresentation, selectArcPresentationSnapshot, extractProfile } from '@inspector/profile-extractor'
import type { ImportBrowserProfileInput } from '@shared/profiles/contracts'
import { toRadiusImportedTabsSnapshot } from './lib/profile-extractor-radius-adapter'
import { readSafariDirectProfile } from './safari-reader'
import { readSafariExport } from './safari-import-export'
import { mapArcImportPresentation } from './arc-import-presentation'

export function browserImportFidelityWarnings(input: ImportBrowserProfileInput): string[] {
  const warnings = [...(input.sourceWarnings ?? [])]
  if (input.sourceBrowser === 'arc' && input.sourcePresentation && input.importOptions?.preferences !== false) {
    warnings.push(...mapArcImportPresentation(input.sourcePresentation).warnings.map(entry => entry.message))
  }
  if (input.importOptions?.tabs !== false) {
    const windows = new Set(input.pendingImportedTabsSnapshot?.tabs.map(tab => tab.windowId).filter(Boolean))
    if (windows.size > 1) warnings.push(`${windows.size} source windows will share one destination Space window; original window identities remain in recovery metadata.`)
  }
  return [...new Set(warnings)]
}

/** Read selected, explicit sources before receipt fingerprinting and before any
 * destination mutation. Never read keys or switch to another account on failure. */
export function prepareBrowserImportSource(input: ImportBrowserProfileInput): ImportBrowserProfileInput {
  if (input.importOptions?.tabs === false || input.pendingImportedTabsSnapshot !== undefined) return input
  const warnings = [...(input.sourceWarnings ?? [])]
  const withWarnings = (snapshot?: ImportBrowserProfileInput['pendingImportedTabsSnapshot']): ImportBrowserProfileInput => ({
    ...input, sourceWarnings: [...new Set(warnings)], ...(snapshot ? { pendingImportedTabsSnapshot: snapshot } : {}),
  })
  if (input.sourceBrowser === 'firefox') {
    const read = readFirefoxSession(input.sourceProfilePath)
    const mapped = firefoxTabsForRadius(read.data)
    warnings.push(...read.warnings.map(entry => entry.message), ...mapped.warnings.map(entry => entry.message))
    return withWarnings(toRadiusImportedTabsSnapshot(mapped.snapshot))
  }
  if (input.sourceBrowser === 'dia') {
    const read = readDiaSession(input.sourceProfilePath, input.sourceUserDataPath)
    warnings.push(...read.warnings.map(entry => entry.message))
    return withWarnings(toRadiusImportedTabsSnapshot(read.value))
  }
  if (input.sourceBrowser === 'safari') {
    const stores = { tabs: true }
    const direct = input.sourceFormat !== 'safari-export' && statSync(input.sourceProfilePath).isDirectory()
    const data = direct
      ? readSafariDirectProfile({ sourceProfilePath: input.sourceProfilePath, stores })
      : readSafariExport({ sourcePath: input.sourceProfilePath, stores })
    warnings.push(...data.warnings.map(entry => entry.message))
    if (data.profiles.length > 1) throw new Error('This Safari archive contains multiple profiles. Export one Safari profile at a time; profiles were not merged and no destination was created.')
    const tabs = data.profiles[0]?.tabs ?? []
    // Keep Radius's existing BrowserState/CloudTabs support. The Ardia direct
    // reader is not a reason to downgrade source formats we already support.
    if (direct && !tabs.length && ['BrowserState.db', 'CloudTabs.db'].some(file => existsSync(join(input.sourceProfilePath, file)))) {
      const extracted = extractProfile({ id: `safari:${input.sourceProfilePath}`, browser: 'safari', browserName: 'Safari',
        profileName: input.sourceProfileName ?? 'Default', profilePath: input.sourceProfilePath,
        supportedSurfaces: ['tabs', 'tabGroups'], availability: [], warnings: [],
      }, { includeBookmarks: false, includeHistory: false, includePreferences: false, includeDownloadHistory: false,
        includeAutofill: false, includeFavicons: false, includeSiteStorage: false })
      warnings.push(...extracted.warnings.map(entry => entry.message))
      if (extracted.tabs) return withWarnings(toRadiusImportedTabsSnapshot(extracted.tabs))
    }
    return withWarnings({ version: 1, tabs: tabs.map(tab => ({ url: tab.url, title: tab.title, sourceId: tab.sourceId,
      pinned: tab.pinned, windowId: `safari-window:${tab.windowIndex}`, active: tab.active })), groups: [],
      activeTabIndex: tabs.findIndex(tab => tab.active) >= 0 ? tabs.findIndex(tab => tab.active) : tabs.length ? 0 : null })
  }
  if (input.sourceBrowser === 'arc' && input.sourceWorkspaceId) {
    const root = input.sourceUserDataPath ?? dirname(input.sourceProfilePath)
    for (const file of [join(dirname(root), 'StorableSidebar.json'), join(root, 'StorableSidebar.json')]) {
      try {
        const selected = selectArcPresentationSnapshot(parseArcPresentation(readFileSync(file, 'utf8')), {
          spaceId: input.sourceWorkspaceId, profileDirectoryName: basename(input.sourceProfilePath), includeFavorites: true,
        })
        warnings.push(...selected.warnings.map(entry => entry.message))
        if (selected.snapshot) return { ...withWarnings(toRadiusImportedTabsSnapshot(selected.snapshot)), sourcePresentation: selected.presentation }
      } catch { /* Try the second documented location, never another profile. */ }
    }
    throw new Error('The selected Arc Space could not be read with its original owner. No other account was substituted.')
  }
  const read = readChromiumSession(input.sourceProfilePath)
  const mapped = chromiumSessionForImport(read.value)
  warnings.push(...read.warnings.map(entry => entry.message), ...mapped.warnings.map(entry => entry.message))
  if (read.status === 'missing') warnings.push('No supported saved session was found in the selected source profile.')
  return withWarnings(toRadiusImportedTabsSnapshot(mapped.snapshot))
}
