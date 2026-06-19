import * as React from 'react'

import { NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH } from '@shared/internal-pages/contracts/chat'
import type { ProjectGitRequestKind, ProjectGitStatusResponse } from '@shared/project-git/contracts'
import { postProjectBranchesToNewtabPage } from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import type { NewtabHostWebContents } from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import { cacheProjectGitSurfaceStatus } from '@renderer/features/tabs/internal-pages/project-git-surface-state'
import type { WebContentsHandle } from '../runtime/tab-manager'

function emptyBranchState(projectPath: string): ProjectGitStatusResponse {
  return {
    success: true,
    projectPath,
    isGitRepository: false,
    currentBranch: null,
    defaultBranch: null,
    dirtyFileCount: 0,
    branches: [],
  }
}

interface ProjectGitRequestMetadata {
  requestId?: number
  requestKind?: ProjectGitRequestKind
}

type ProjectGitBridgePayload = Record<string, unknown>

function toProjectGitBridgePayload(payload: unknown): ProjectGitBridgePayload {
  return payload !== null && typeof payload === 'object' ? payload as ProjectGitBridgePayload : {}
}

function optionalPayloadString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function resolveProjectPath(currentProjectPath: string | null, requestedProjectPath?: string | null): string | null {
  const current = currentProjectPath?.trim() || null
  const requestedValue = requestedProjectPath?.trim() || null
  const requested = requestedValue === NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH ? null : requestedValue
  if (current && requested && requested !== current) return current
  return requested ?? current
}

async function refreshProjectBranches(
  wc: NewtabHostWebContents,
  projectPath: string | null,
  metadata: ProjectGitRequestMetadata = {},
): Promise<ProjectGitStatusResponse> {
  if (!projectPath) {
    const response = withRequestMetadata(emptyBranchState(''), metadata)
    postProjectBranchesToNewtabPage(wc, response)
    return response
  }
  const response = withRequestMetadata(await window.browserShell.projectGit.status({ projectPath }), metadata)
  cacheProjectGitSurfaceStatus(response)
  postProjectBranchesToNewtabPage(wc, response)
  return response
}

function metadataFromPayload(rawPayload: unknown, requestKind: ProjectGitRequestKind): ProjectGitRequestMetadata {
  const payload = toProjectGitBridgePayload(rawPayload)
  const requestId = Number(payload?.requestId)
  return {
    requestKind: typeof payload.requestKind === 'string' ? payload.requestKind as ProjectGitRequestKind : requestKind,
    ...(Number.isFinite(requestId) ? { requestId } : {}),
  }
}

function withRequestMetadata(
  response: ProjectGitStatusResponse,
  metadata: ProjectGitRequestMetadata,
): ProjectGitStatusResponse {
  return {
    ...response,
    ...metadata,
  }
}

export function useNewtabProjectGitBridge(
  activeWebContents: WebContentsHandle | null,
  projectPath?: string | null,
) {
  const latestRef = React.useRef({
    activeWebContents,
    projectPath: projectPath ?? null,
  })
  latestRef.current = {
    activeWebContents,
    projectPath: projectPath ?? null,
  }

  React.useEffect(() => {
    const wc = activeWebContents as NewtabHostWebContents | null
    if (!wc) return
    void refreshProjectBranches(wc, projectPath?.trim() || null)
  }, [activeWebContents, projectPath])

  React.useEffect(() => {
    return subscribeToNewtabReady(({ browserTabId }) => {
      const latest = latestRef.current
      const wc = latest.activeWebContents as NewtabHostWebContents | null
      if (!wc || wc.id !== browserTabId) return
      void refreshProjectBranches(wc, latest.projectPath?.trim() || null)
    })
  }, [])

  React.useEffect(() => {
    const wc = activeWebContents as NewtabHostWebContents | null
    if (!wc) return
    let disposed = false
    let cleanup: Array<() => void> = []

    const install = async () => {
      try {
        await wc.internalPages?.refreshInfo?.()
      } catch {
        // Non-internal pages do not need branch handlers.
      }
      try {
        await wc.internalPages?.whenReady?.()
      } catch {
        // Older contentview builds may not expose whenReady; install anyway.
      }
      if (disposed) return
      const onMessage = wc.internalPages?.onMessage
      if (!onMessage) return

      const handleRefresh = (rawPayload: unknown) => {
        const payload = toProjectGitBridgePayload(rawPayload)
        const path = resolveProjectPath(latestRef.current.projectPath, optionalPayloadString(payload.projectPath))
        void refreshProjectBranches(wc, path, metadataFromPayload(rawPayload, 'refresh'))
      }
      const handleCheckout = (rawPayload: unknown) => {
        const payload = toProjectGitBridgePayload(rawPayload)
        const path = resolveProjectPath(latestRef.current.projectPath, optionalPayloadString(payload.projectPath))
        const branchName = String(payload?.branchName ?? '').trim()
        const metadata = metadataFromPayload(rawPayload, 'checkout')
        if (!path || !branchName) return
        void window.browserShell.projectGit
          .checkoutBranch({ projectPath: path, branchName })
          .then((response) => {
            const nextResponse = withRequestMetadata(response, metadata)
            cacheProjectGitSurfaceStatus(nextResponse)
            postProjectBranchesToNewtabPage(wc, nextResponse)
          })
      }
      const handleCreateCheckout = (rawPayload: unknown) => {
        const payload = toProjectGitBridgePayload(rawPayload)
        const path = resolveProjectPath(latestRef.current.projectPath, optionalPayloadString(payload.projectPath))
        const branchName = String(payload?.branchName ?? '').trim()
        const metadata = metadataFromPayload(rawPayload, 'create-checkout')
        if (!path || !branchName) return
        void window.browserShell.projectGit
          .createAndCheckoutBranch({ projectPath: path, branchName })
          .then((response) => {
            const nextResponse = withRequestMetadata(response, metadata)
            cacheProjectGitSurfaceStatus(nextResponse)
            postProjectBranchesToNewtabPage(wc, nextResponse)
          })
      }
      const handleCommitCheckout = (rawPayload: unknown) => {
        const payload = toProjectGitBridgePayload(rawPayload)
        const path = resolveProjectPath(latestRef.current.projectPath, optionalPayloadString(payload.projectPath))
        const branchName = String(payload?.branchName ?? '').trim()
        const message = String(payload?.message ?? '').trim()
        const includeUnstaged = payload?.includeUnstaged !== false
        const metadata = metadataFromPayload(rawPayload, 'commit-checkout')
        if (!path || !branchName) return
        void window.browserShell.projectGit
          .commitAndCheckoutBranch({ projectPath: path, branchName, message, includeUnstaged })
          .then((response) => {
            const nextResponse = withRequestMetadata(response, metadata)
            cacheProjectGitSurfaceStatus(nextResponse)
            postProjectBranchesToNewtabPage(wc, nextResponse)
          })
      }

      cleanup = [
        onMessage('chat:project-branches-refresh', handleRefresh),
        onMessage('newtab:project-branches-refresh', handleRefresh),
        onMessage('chat:project-branch-checkout', handleCheckout),
        onMessage('newtab:project-branch-checkout', handleCheckout),
        onMessage('chat:project-branch-create-checkout', handleCreateCheckout),
        onMessage('newtab:project-branch-create-checkout', handleCreateCheckout),
        onMessage('chat:project-branch-commit-checkout', handleCommitCheckout),
        onMessage('newtab:project-branch-commit-checkout', handleCommitCheckout),
      ]
    }

    void install()
    return () => {
      disposed = true
      for (const unsubscribe of cleanup) {
        unsubscribe()
      }
      cleanup = []
    }
  }, [activeWebContents])
}
