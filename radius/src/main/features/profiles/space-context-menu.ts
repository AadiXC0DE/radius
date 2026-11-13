import type { MenuItemConstructorOptions } from 'electron'
import type { SettingsWindowShowOptions } from '@shared/settings/contracts'

/** Capture the clicked identity, and re-resolve it before every menu action. */
export function spaceContextMenuItems(spaceId: string, host: {
  space: (id: string) => { profileId: string; icon?: string } | null
  profiles: () => readonly { id: string; name: string; offTheRecord?: boolean }[]
  openThemeEditor: (spaceId: string) => unknown
  openIconEditor: (spaceId: string) => unknown
  removeIcon: (spaceId: string) => void
  openSettings: (options: SettingsWindowShowOptions) => unknown
  setProfile: (spaceId: string, profileId: string) => Promise<void>
  canDelete: (spaceId: string) => boolean
  deleteSpace: (spaceId: string) => Promise<void>
  reportError: (error: unknown) => void
  sourceWindowId: number
}): MenuItemConstructorOptions[] {
  const selected = host.space(spaceId)
  if (!selected) return []
  const edit = (spaceEditor: SettingsWindowShowOptions['spaceEditor']) => () => {
    const space = host.space(spaceId)
    if (space) host.openSettings({ section: 'spaces', spaceId, spaceEditor,
      profileId: space.profileId, sourceWindowId: host.sourceWindowId })
  }
  return [
    { label: 'Change Space Icon…', click: () => { if (host.space(spaceId)) host.openIconEditor(spaceId) } },
    { label: 'Remove icon', enabled: Boolean(selected.icon), click: () => {
      if (!host.space(spaceId)?.icon) return
      try { host.removeIcon(spaceId) } catch (error) { host.reportError(error) }
    } },
    { label: 'Rename Space…', click: edit('rename') },
    { label: 'Edit Theme Color…', click: () => { if (host.space(spaceId)) host.openThemeEditor(spaceId) } },
    { label: 'Set Profile', submenu: [
      ...host.profiles().filter(profile => !profile.offTheRecord).map(profile => ({
        label: profile.name, type: 'checkbox' as const, checked: profile.id === selected.profileId,
        click: () => {
          const current = host.space(spaceId)
          if (!current || current.profileId === profile.id || !host.profiles().some(p => p.id === profile.id && !p.offTheRecord)) return
          void host.setProfile(spaceId, profile.id).catch(host.reportError)
        },
      })),
      { type: 'separator' },
      { label: 'New Profile…', click: () => {
        if (host.space(spaceId)) host.openSettings({ section: 'profiles', createProfile: true,
          sourceWindowId: host.sourceWindowId })
      } },
    ] },
    { type: 'separator' },
    { label: 'Delete Space…', enabled: host.canDelete(spaceId), click: () => {
      if (!host.space(spaceId) || !host.canDelete(spaceId)) return
      void host.deleteSpace(spaceId).catch(host.reportError)
    } },
  ]
}
