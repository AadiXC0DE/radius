import type { BrowserShellImportedTabsSnapshot, DiscoveredBrowserImportProfile } from '@shared/profiles/contracts'
import type { ImportJob } from './flow'
import { tabsForImport } from './plan'

export type SpaceImportPreview = {
  profiles: number
  spaces: Array<{
    id: string
    name: string
    profileName: string
    counts: { pinned: number; other: number; groups: number } | null
    deferred: boolean
  }>
}

/** A metadata-only projection of the executor's selected jobs. No file/key reads.
 * Dia's final encrypted tree is read only after consent: never turn its absence
 * into a claim of zero tabs, or its discovered shell into an exact Space count.
 */
export function previewSpaceImport(jobs: readonly ImportJob[]): SpaceImportPreview {
  return {
    profiles: jobs.length,
    spaces: jobs.flatMap(job => (job.spaces ?? [job.candidate]).map(candidate => {
      const original = candidate.data as DiscoveredBrowserImportProfile | undefined
      const deferred = candidate.source === 'dia'
      const snapshot: BrowserShellImportedTabsSnapshot | undefined = deferred
        ? undefined
        : tabsForImport(original?.pendingImportedTabsSnapshot, job.includeOpenTabs)
      return {
        id: candidate.id,
        name: candidate.name,
        profileName: original?.profileName ?? job.candidate.name,
        deferred,
        counts: snapshot ? {
          pinned: snapshot.tabs.filter(tab => tab.pinned).length,
          other: snapshot.tabs.filter(tab => !tab.pinned).length,
          groups: snapshot.groups.length,
        } : null,
      }
    })),
  }
}
