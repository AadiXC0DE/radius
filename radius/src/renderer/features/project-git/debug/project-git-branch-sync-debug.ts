const PROJECT_GIT_BRANCH_SYNC_DEBUG_ENABLED =
  import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'

const PROJECT_GIT_BRANCH_SYNC_PREFIX = '[project-git:branch-sync]'

export function debugProjectGitBranchSync(
  stage: string,
  detail: Record<string, unknown> = {},
): void {
  if (!PROJECT_GIT_BRANCH_SYNC_DEBUG_ENABLED) return

  const payload = {
    timestamp: new Date().toISOString(),
    performanceNowMs:
      typeof performance === 'undefined' ? null : Math.round(performance.now()),
    ...detail,
  }

  console.info(PROJECT_GIT_BRANCH_SYNC_PREFIX, stage, JSON.stringify(payload))

  if (typeof window !== 'undefined') {
    // Use the shared sink in both WebUI and extension pages. The old
    // debug:project-git-branch-sync message had no host receiver.
    try {
      void window.browserShell?.debugLog?.({
        runId: 'project-git-branch-sync',
        hypothesisId: 'branch-sync',
        location: 'project-git-branch-sync-debug',
        message: stage,
        data: payload,
      })?.catch(() => {})
    } catch {
      // A missing or shutting-down bridge must not affect branch operations.
    }
  }
}
