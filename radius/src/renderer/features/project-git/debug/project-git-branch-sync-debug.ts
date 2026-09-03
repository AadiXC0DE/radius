const PROJECT_GIT_BRANCH_SYNC_DEBUG_ENABLED =
  import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'

const PROJECT_GIT_BRANCH_SYNC_PREFIX = '[project-git:branch-sync]'
export const PROJECT_GIT_BRANCH_SYNC_DEBUG_CHANNEL = 'debug:project-git-branch-sync'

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

  if (typeof window !== 'undefined' && window.location.protocol === 'radius:') {
    const pageBridge = (window as typeof window & {
      contentViewPage?: {
        postMessage?: (channel: string, payload?: unknown) => void
      }
    }).contentViewPage
    pageBridge?.postMessage?.(PROJECT_GIT_BRANCH_SYNC_DEBUG_CHANNEL, { stage, payload })
  }
}
