import type { NativeSettingsInfoRowSnapshot as Row, NativeSettingsPaneSnapshot, SettingsSectionId } from '@shared/settings/types'
import type { SettingsImportFlow } from './flow'

/** Imports remain reachable independently of unavailable management panes. */
export function arrangeSettingsImports(
  panes: Record<SettingsSectionId, NativeSettingsPaneSnapshot>,
  flow: SettingsImportFlow,
): void {
  const header = (id: string, label: string): Row => ({ id, label, kind: 'section-header' })
  const manage = (id: string, label: string, url: string, icon: string): Row => ({
    id, label, value: icon, actionPayload: { type: 'open-profile-url', url },
  })
  panes.spaces.listRows = flow.entryRows('tabs', 'Bring in spaces and tabs')
  panes.profiles.listRows = flow.entryRows('browser', 'Bring in profiles')
  panes.general.rows = [
    ...(panes.general.rows ?? []),
    header('general-imports', 'Bring In'),
    ...flow.entryRows('passwords', 'Bring in passwords'),
  ]
  panes.autofill.rows = [...(panes.autofill.rows ?? []), ...flow.entryRows('autofill', 'Bring in cards and addresses')]
  panes.extensions.rows = [
    ...(panes.extensions.rows ?? []),
    header('extensions-import-section', ''),
    ...flow.entryRows('extensions', 'Bring in extensions'),
  ]
  const profileRows = panes.profiles.rows ?? []
  panes.profiles.rows = [
    ...profileRows.filter((row) => !['passwords', 'credit-cards'].includes(row.id)),
    header('profile-bookmarks', 'Bookmarks'),
    manage('bookmarks', 'Bookmarks', 'radius://bookmarks', 'bookmark'),
    ...flow.entryRows('bookmarks', 'Bring in bookmarks'),
    { id: 'import-bookmark-export', label: 'Export bookmarks', buttonLabel: 'Export…', actionPayload: { type: 'import-data', operation: 'open', kind: 'bookmarks', id: 'export' } },
    header('profile-history', 'Browsing history'),
    manage('history', 'History', 'radius://history', 'clock'),
    ...flow.entryRows('history', 'Bring in history'),
    ...flow.historyRows(),
  ]
  panes.imports = flow.snapshot()
}
