import { resolve } from 'node:path'
import type { BrowserImportRunInput, ImportBrowserProfileInput } from '@shared/profiles/contracts'

export type BrowserImportProfilePlan = {
  /** Names never participate in account identity. */
  sourceKey: string
  members: Array<{ index: number; input: ImportBrowserProfileInput }>
}

/** One source account becomes one Radius Profile. Its workspaces become
 * Spaces, not independent copies of its sign-in store. This is run-local;
 * re-import reconciliation requires a separately reviewed durable receipt. */
export function planBrowserImport(input: BrowserImportRunInput): BrowserImportProfilePlan[] {
  const groups = new Map<string, BrowserImportProfilePlan>()
  const seen = new Set<string>()
  input.profiles.forEach((profile, index) => {
    if (profile.sourceWorkspaceId && (profile.sourceWorkspaceName ?? profile.sourceProfileName ?? '').trim().length > 80) {
      throw new Error('A selected Space name exceeds the current 80-character limit. No names were truncated.')
    }
    const sourceKey = JSON.stringify([profile.sourceBrowser, resolve(profile.sourceProfilePath)])
    const identity = JSON.stringify([sourceKey, profile.sourceWorkspaceId ?? null])
    if (seen.has(identity)) throw new Error('The same browser profile or space was selected more than once. Rescan and retry the import.')
    seen.add(identity)
    const group = groups.get(sourceKey)
    if (group) {
      if (!profile.sourceWorkspaceId || group.members.some(member => !member.input.sourceWorkspaceId)) {
        throw new Error('A source profile and its spaces cannot be imported twice in the same run.')
      }
      const keys = new Set([...Object.keys(group.members[0].input.importOptions ?? {}), ...Object.keys(profile.importOptions ?? {})])
      if ([...keys].some(key => {
        const field = key as keyof NonNullable<ImportBrowserProfileInput['importOptions']>
        return group.members[0].input.importOptions?.[field] !== profile.importOptions?.[field]
      })) throw new Error('Spaces sharing one source account must use the same data-import selection.')
      group.members.push({ index, input: profile })
    } else {
      groups.set(sourceKey, { sourceKey, members: [{ index, input: profile }] })
    }
  })
  for (const group of groups.values()) {
    if (group.members.length > 50) throw new Error('This source profile exceeds the current 50-space session limit. No spaces were dropped.')
  }
  return [...groups.values()]
}
