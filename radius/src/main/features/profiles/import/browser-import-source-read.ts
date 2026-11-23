import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { readChromiumSession, readDiaSession, chromiumSessionForImport, readFirefoxSession, firefoxTabsForRadius, parseArcPresentation, selectArcPresentationSnapshot, extractProfile } from '@inspector/profile-extractor'
import type { ImportBrowserProfileInput } from '@shared/profiles/contracts'
import { isExpectedProfileExtractorWarning, toRadiusImportedTabsSnapshot } from './lib/profile-extractor-radius-adapter'
import { readSafariDirectProfile } from './safari-reader'
import { readSafariExport } from './safari-import-export'
import { mapArcImportPresentation } from './arc-import-presentation'

/** `warnings` is the list shown to the user; `expected` names its by-design entries. */
export function classifyBrowserImportFidelityWarnings(input: ImportBrowserProfileInput): { warnings: string[]; expected: string[] } {
  const warnings = [...(input.sourceWarnings ?? [])]
  const expected = [...(input.sourceExpectedWarnings ?? [])]
  // Appearance a Space cannot represent, and windows merged into one Space, are by design.
  const addExpected = (messages: readonly string[]): void => { warnings.push(...messages); expected.push(...messages) }
  if (input.sourceBrowser === 'arc' && input.sourcePresentation && input.importOptions?.preferences !== false) {
    addExpected(mapArcImportPresentation(input.sourcePresentation).warnings.map(entry => entry.message))
  }
  if (input.importOptions?.tabs !== false) {
    const windows = new Set(input.pendingImportedTabsSnapshot?.tabs.map(tab => tab.windowId).filter(Boolean))
    if (windows.size > 1) addExpected([`${windows.size} source windows will share one destination Space window; original window identities remain in recovery metadata.`])
  }
  return { warnings: [...new Set(warnings)], expected: [...new Set(expected)] }
}

export function browserImportFidelityWarnings(input: ImportBrowserProfileInput): string[] {
  return classifyBrowserImportFidelityWarnings(input).warnings
}

/** Read selected, explicit sources before receipt fingerprinting and before any
 * destination mutation. Never read keys or switch to another account on failure. */
export function prepareBrowserImportSource(input: ImportBrowserProfileInput): ImportBrowserProfileInput {
  if (input.importOptions?.tabs === false || input.pendingImportedTabsSnapshot !== undefined) return input
  const warnings = [...(input.sourceWarnings ?? [])]
  const expected = [...(input.sourceExpectedWarnings ?? [])]
  const add = (entries: readonly { message: string; code?: string }[]): void => {
    for (const entry of entries) {
      warnings.push(entry.message)
      if (isExpectedProfileExtractorWarning(entry)) expected.push(entry.message)
    }
  }
  const withWarnings = (snapshot?: ImportBrowserProfileInput['pendingImportedTabsSnapshot']): ImportBrowserProfileInput => ({
    ...input, sourceWarnings: [...new Set(warnings)],
    ...(expected.length ? { sourceExpectedWarnings: [...new Set(expected)] } : {}),
    ...(snapshot ? { pendingImportedTabsSnapshot: snapshot } : {}),
  })
  if (input.sourceBrowser === 'firefox') {
    const read = readFirefoxSession(input.sourceProfilePath)
    const mapped = firefoxTabsForRadius(read.data)
    add(read.warnings); add(mapped.warnings)
    return withWarnings(toRadiusImportedTabsSnapshot(mapped.snapshot))
  }
  if (input.sourceBrowser === 'dia') {
    const read = readDiaSession(input.sourceProfilePath, input.sourceUserDataPath)
    add(read.warnings)
    return withWarnings(toRadiusImportedTabsSnapshot(read.value))
  }
  if (input.sourceBrowser === 'safari') {
    const stores = { tabs: true }
    const direct = input.sourceFormat !== 'safari-export' && statSync(input.sourceProfilePath).isDirectory()
    const data = direct
      ? readSafariDirectProfile({ sourceProfilePath: input.sourceProfilePath, stores })
      : readSafariExport({ sourcePath: input.sourceProfilePath, stores })
    add(data.warnings)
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
      add(extracted.warnings)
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
        add(selected.warnings)
        if (selected.snapshot) return { ...withWarnings(toRadiusImportedTabsSnapshot(selected.snapshot)), sourcePresentation: selected.presentation }
      } catch { /* Try the second documented location, never another profile. */ }
    }
    throw new Error('The selected Arc Space could not be read with its original owner. No other account was substituted.')
  }
  const read = readChromiumSession(input.sourceProfilePath)
  const mapped = chromiumSessionForImport(read.value)
  add(read.warnings); add(mapped.warnings)
  if (read.status === 'missing') {
    // A profile that was never used, or closed with no windows, has nothing to bring in.
    const missing = 'No supported saved session was found in the selected source profile.'
    warnings.push(missing); expected.push(missing)
  }
  return withWarnings(toRadiusImportedTabsSnapshot(mapped.snapshot))
}
