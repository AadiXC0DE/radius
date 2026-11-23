import type { DiscoveredBrowserImportProfile } from '@shared/profiles/contracts'
import type { ImportReadTask } from '../background-import-task'

export type DiaFaviconsReadTask = Extract<ImportReadTask, { kind: 'dia-favicons' }>

// Dia keeps each tab's artwork, including favorites that were never loaded,
// outside the Chromium Favicons store. Carry it on the snapshot so the review
// preview and the imported tabs both show it. Local files only, read off-thread.
export async function attachDiaTabFavicons(
  profiles: DiscoveredBrowserImportProfile[],
  readDiaFavicons: (task: DiaFaviconsReadTask) => Promise<Array<string | null>>,
): Promise<DiscoveredBrowserImportProfile[]> {
  const tabKey = (tab: { url: string; sourceId?: string }) => `${tab.sourceId ?? ''}\u0000${tab.url}`
  // expandDiaImportSpaces yields one entry per Dia Space, all sharing the
  // source profile. Read each source profile once, with the union of its
  // Spaces' tabs, and one worker at a time.
  const groups = new Map<string, {
    profilePath: string
    userDataPath?: string
    tabs: Map<string, { url: string; sourceId?: string }>
  }>()
  for (const profile of profiles) {
    const tabs = profile.browser === 'dia' ? profile.pendingImportedTabsSnapshot?.tabs : undefined
    if (!tabs?.length) continue
    const group = groups.get(profile.profilePath) ?? {
      profilePath: profile.profilePath,
      userDataPath: profile.userDataPath,
      tabs: new Map(),
    }
    for (const tab of tabs) group.tabs.set(tabKey(tab), { url: tab.url, sourceId: tab.sourceId })
    groups.set(profile.profilePath, group)
  }
  const iconsByProfilePath = new Map<string, Map<string, string>>()
  for (const group of groups.values()) {
    const tabs = [...group.tabs.values()]
    try {
      const icons = await readDiaFavicons({
        kind: 'dia-favicons',
        profilePath: group.profilePath,
        userDataPath: group.userDataPath,
        tabs,
      })
      const byTab = new Map<string, string>()
      tabs.forEach((tab, index) => {
        const icon = icons[index]
        if (icon) byTab.set(tabKey(tab), icon)
      })
      iconsByProfilePath.set(group.profilePath, byTab)
    } catch {
      // Site icons are cosmetic: the tabs still import and load their own later.
    }
  }
  return profiles.map((profile) => {
    const snapshot = profile.pendingImportedTabsSnapshot
    const icons = iconsByProfilePath.get(profile.profilePath)
    if (profile.browser !== 'dia' || !snapshot?.tabs.length || !icons?.size) return profile
    return { ...profile, pendingImportedTabsSnapshot: { ...snapshot, tabs: snapshot.tabs.map((tab) => {
      const icon = icons.get(tabKey(tab))
      return icon && !tab.favicons?.length ? { ...tab, favicons: [icon] } : tab
    }) } }
  })
}
