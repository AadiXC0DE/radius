import type { NativeSettingsInfoRowSnapshot, NativeSettingsPaneSnapshot, SettingsSectionId } from './types'

/** Arrange existing controls by task, preserving their action payloads. */
export function arrangeNativeSettingsPanes(panes: Record<SettingsSectionId, NativeSettingsPaneSnapshot>): void {
  const rows = (id: SettingsSectionId) => panes[id]?.rows ?? []
  const take = (id: SettingsSectionId, ids: string[]) => {
    const selected = rows(id).filter(row => ids.includes(row.id))
    if (panes[id]) panes[id].rows = rows(id).filter(row => !ids.includes(row.id))
    return selected
  }
  const page = (id: SettingsSectionId, label: string, icon: string, pageRows: NativeSettingsInfoRowSnapshot[]): NativeSettingsPaneSnapshot => ({
    id, label, title: label, toolbarLabel: label, toolbarIcon: icon, kind: 'rows', rows: pageRows,
  })

  const theme = take('account', ['theme-preference']).map(row => ({
    ...row, label: 'Theme', menuOptions: undefined,
    segmentOptions: row.segmentOptions ?? row.menuOptions, segmentControlWidth: 224,
  }))
  take('account', ['appearance-header'])
  panes.account.fields = panes.account.fields?.filter(field => field.id !== 'redirect')
  panes.appearance = {
    ...page('appearance', 'Appearance', 'circle.lefthalf.filled', [...theme, ...rows('tabs')]),
    kind: 'tabs', tabs: panes.tabs?.tabs,
  }
  // Keep the legacy key usable by native callers that have not normalized a URL.
  panes.tabs = { ...panes.appearance, id: 'tabs' }
  panes.general = page('general', 'General', 'gearshape', rows('general'))
  panes.extensions = page('extensions', 'Extensions', 'puzzlepiece.extension', take('advanced', ['disable-extension-newtab-overrides']))
  panes.privacy.rows = [...rows('privacy'), ...take('advanced', ['share-chat-telemetry'])]

  const aiIds = ['default-chat-effort', 'enter-during-turn', 'hide-reasoning-events', 'add-co-author-trailer', 'completion-sound']
  const aiRows = take('advanced', aiIds)
  // Agents on other Macs (including Radius-hosted Cloud Macs) keep their own headers and follow the conversation controls.
  const cloudMacIds = rows('advanced')
    .filter(row => row.id === 'cloud-macs-header' || row.id === 'cloud-mac-create' || row.id.startsWith('cloud-mac-'))
    .map(row => row.id)
  const otherMacRows = take('advanced', [
    'claude-other-macs-header',
    'claude-other-macs',
    'claude-other-macs-sign-in',
    'claude-other-macs-lend-sign-in',
    'codex-other-macs-sign-in',
    ...cloudMacIds,
  ])
  panes.chat = {
    ...panes.chat, label: 'AI', title: 'AI', toolbarLabel: 'AI',
    rows: [...rows('chat'), ...(aiRows.length ? [{ id: 'ai-preferences-header', label: 'Conversations', kind: 'section-header' as const }, ...aiRows] : []), ...otherMacRows],
  }
  take('advanced', ['files-header', 'advanced-extensions-header', 'advanced-chat-header'])
  panes.advanced = {
    ...panes.advanced, label: 'Developers', title: 'Developers', toolbarLabel: 'Developers',
    rows: rows('advanced').map(row => row.id === 'radius-config'
      ? { ...row, buttonLabel: 'Open…', value: undefined }
      : row),
  }
  panes.about = { ...panes.about, label: 'About', title: 'About', toolbarLabel: 'About' }
}
