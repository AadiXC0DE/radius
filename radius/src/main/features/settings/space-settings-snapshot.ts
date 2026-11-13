import { defaultSpaceLook, spaceLookAccent } from '@shared/profiles/space-look'
import type { BrowserShellSpace } from '@shared/profiles/spaces'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { PROFILE_COLOR_PALETTE, getProfileColorDefinition } from '@shared/profiles/palette'
import type { NativeSettingsPaneSnapshot } from '@shared/settings/types'
import { importSourceName, type SettingsImportSource } from '@shared/settings/import-data'

export function buildSpaceSettingsSnapshot(
  spaces: readonly BrowserShellSpace[],
  profiles: readonly BrowserShellProfileRecord[],
  preferredProfileId?: string,
  shortcuts: readonly string[] = [],
  tabCounts: ReadonlyMap<string, number> = new Map(),
  downloads: { defaultDirectory: string | ((profileId: string) => string); directory(id: string): string | undefined } = { defaultDirectory: '', directory: () => undefined },
): NonNullable<NativeSettingsPaneSnapshot['spaces']> {
  const available = profiles.filter(profile => !profile.offTheRecord)
  const byId = new Map(available.map(profile => [profile.id, profile]))
  const visible = spaces.filter(space => byId.has(space.profileId))
  return {
    items: visible.flatMap((space, index) => {
      const profile = byId.get(space.profileId)
      if (!profile) return []
      const color = getProfileColorDefinition(space.color)
      const peers = visible.filter(other => other.profileId === space.profileId && other.id !== space.id)
      const signInsDescription = peers.length ? `Same sign-ins as ${peers[0].name}${peers.length > 1 ? ` + ${peers.length - 1}` : ''}` : 'Its own sign-ins'
      const origin = space.importOrigin
      const source = origin?.browser ?? profile.importedFromBrowser
      const sourceName = origin?.profileName ?? profile.importedFromProfileName
      const originDescription = source ? `From ${importSourceName(source as SettingsImportSource)}${sourceName ? ` › ${sourceName}` : ''}${origin?.spaceName && origin.spaceName !== sourceName && origin.spaceName !== space.name ? ` › ${origin.spaceName}` : ''}` : undefined
      return [{ id: space.id, name: space.name, profileId: profile.id, profileName: profile.name,
        originDescription, signInsDescription, linkedSpaceId: peers[0]?.id,
        canDelete: visible.some(other => other.profileId === space.profileId && other.id !== space.id),
        downloadDirectory: downloads.directory(space.id), defaultDownloadDirectory: typeof downloads.defaultDirectory === 'function' ? downloads.defaultDirectory(profile.id) : downloads.defaultDirectory,
        icon: space.icon, shortcut: shortcuts[index] || undefined, tabCount: tabCounts.get(space.id), colorId: color.id, colorHex: space.look ? spaceLookAccent(space.look) : color.hex, look: space.look ?? defaultSpaceLook(space.color) }]
    }),
    profiles: available.map(({ id, name }) => ({ id, name })),
    colorOptions: PROFILE_COLOR_PALETTE.map(({ id, hex, label }) => ({ id, hex, label })),
    nextShortcut: shortcuts[visible.length] || undefined,
    defaultProfileId: preferredProfileId && byId.has(preferredProfileId) ? preferredProfileId : available[0]?.id,
  }
}

let readSpaceTabCounts: () => ReadonlyMap<string, number> = () => new Map()
export function configureSpaceSettingsTabCounts(read: () => ReadonlyMap<string, number>): void { readSpaceTabCounts = read }
export function spaceSettingsTabCounts(): ReadonlyMap<string, number> { return readSpaceTabCounts() }
