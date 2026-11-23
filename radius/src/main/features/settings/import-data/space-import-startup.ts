import type { SpaceImportRecoveryResult } from './space-import-reconciliation'

export interface SpaceImportStartupIssue {
  reason: 'journal-unreadable' | 'recovery-needs-attention'
  pendingCount?: number
}

/** Recover before ordinary restore. Acknowledgement allows existing state to
 * open, not another import, rollback, journal deletion, or a success receipt. */
export async function acknowledgeSpaceImportRecovery(deps: {
  recover(): SpaceImportRecoveryResult[]
  acknowledge(issue: SpaceImportStartupIssue): Promise<boolean>
}): Promise<boolean> {
  let issue: SpaceImportStartupIssue | undefined
  try {
    const results = deps.recover()
    const pendingCount = results.filter(result => result.state === 'needs-attention').length
    if (pendingCount) issue = { reason: 'recovery-needs-attention', pendingCount }
  } catch {
    issue = { reason: 'journal-unreadable' }
  }
  return issue ? deps.acknowledge(issue) : true
}

export function spaceImportRecoveryMessage(issue: SpaceImportStartupIssue): {
  message: string; detail: string
} {
  return {
    message: 'An interrupted browser import needs review',
    detail: (issue.reason === 'journal-unreadable'
      ? 'Radius could not read the import recovery record.'
      : `${issue.pendingCount} interrupted import operation(s) could not be safely reconciled.`)
      + ' Existing browser data and recovery records have been preserved. No source passwords or sign-ins were read again. Continuing opens the data currently saved; it does not mark the import complete. Do not repeat the import until the recovery issue has been reviewed.',
  }
}
