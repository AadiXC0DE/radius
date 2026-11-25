import type { NativeSettingsInfoRowSnapshot } from '@shared/settings/types'
import type { BrowserShellUpdateState } from '@shared/updates/contracts'
import { generalSettingsUpdateRow } from '@shared/updates/native-update-presentation'
import type { NativeSettingsPreferences } from './settings-preferences-store'

export function buildGeneralSettingsRows(preferences: Pick<NativeSettingsPreferences,
  'keepMacAwake' | 'warnBeforeQuitting' | 'updateAutomatically' | 'spaceSwipeHaptics' | 'fitPdfsInSplitView' | 'animatePaneInsertion'>, updates: BrowserShellUpdateState, runtime: {
  downloads: { defaultDirectory: string; promptForDownload: boolean; defaultDirectoryPref?: { userModifiable?: boolean }; promptForDownloadPref?: { userModifiable?: boolean } }
  openAtLogin: boolean
  loginSupported: boolean
}): NativeSettingsInfoRowSnapshot[] {
  const toggle = (id: string, label: string, key: 'keepMacAwake' | 'warnBeforeQuitting' | 'updateAutomatically' | 'spaceSwipeHaptics' | 'fitPdfsInSplitView' | 'animatePaneInsertion', description?: string): NativeSettingsInfoRowSnapshot => ({
    id, label, kind: 'checkbox', description, checkboxValue: preferences[key],
    actionPayload: { type: 'update-preference', key, value: !preferences[key] },
  })
  const nightly = updates.requestedChannel === 'nightly'
  return [
    generalSettingsUpdateRow(updates),
    { id: 'nightly-builds', label: 'Nightly builds', kind: 'checkbox', description: 'Install new builds before Stable.',
      checkboxValue: nightly, enabled: updates.updateChecksEnabled && updates.status !== 'installing' && updates.status !== 'downloading',
      actionPayload: { type: 'set-update-channel', channel: nightly ? 'stable' : 'nightly' } },
    { ...toggle('update-automatically', 'Update automatically', 'updateAutomatically', 'Restart Radius to install updates while your Mac is idle.'), enabled: updates.updateChecksEnabled },
    { id: 'general-startup', label: '', kind: 'section-header' },
    { id: 'open-at-login', label: 'Open at Login', kind: 'checkbox', checkboxValue: runtime.openAtLogin,
      enabled: runtime.loginSupported, description: runtime.loginSupported ? undefined : 'Available in the installed macOS app.',
      actionPayload: { type: 'update-preference', key: 'openAtLogin', value: !runtime.openAtLogin } },
    toggle('keep-mac-awake', 'Keep Mac Awake', 'keepMacAwake', 'While plugged in, so tasks keep running.'),
    toggle('warn-before-quitting', 'Warn Before Quitting', 'warnBeforeQuitting'),
    toggle('space-swipe-haptics', 'Space Swipe Haptics', 'spaceSwipeHaptics', 'Feel a subtle tick when swiping between spaces.'),
    toggle('animate-pane-insertion', 'Animate new split panes', 'animatePaneInsertion', 'Make room for new panes with a brief scale and fade. Respects Reduce Motion.'),
    toggle('fit-pdfs-in-split-view', 'Fit PDFs to split pane width', 'fitPdfsInSplitView', 'Keep the full page width visible when tabs are split. Restore the previous zoom when unsplit.'),
    { id: 'general-downloads', label: '', kind: 'section-header' },
    { id: 'default-download-directory', label: 'Save downloads to', description: runtime.downloads.defaultDirectory,
      buttonLabel: 'Change…', buttonEnabled: runtime.downloads.defaultDirectoryPref?.userModifiable !== false,
      actionPayload: { type: 'choose-default-download-directory' } },
    { id: 'ask-download-location', label: 'Ask where to save each file', kind: 'checkbox', checkboxValue: runtime.downloads.promptForDownload,
      enabled: runtime.downloads.promptForDownloadPref?.userModifiable !== false,
      actionPayload: { type: 'set-ask-download-location', value: !runtime.downloads.promptForDownload } },
    { id: 'finder-file-uploads', label: 'Choose files to upload in Finder', kind: 'checkbox', checkboxValue: true,
      enabled: false, description: 'Radius currently uses the macOS file picker for all uploads.' },
  ]
}
