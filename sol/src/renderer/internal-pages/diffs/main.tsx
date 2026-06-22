import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'

import { buildSolCoreProjectGitDiffPageUrl, parseProjectGitDiffPageUrl } from '@shared/internal-pages/urls'
import { PROJECT_GIT_DIFF_SET_TURN_FILES_CHANNEL } from '@shared/internal-pages/contracts/diffs'
import {
  applyInternalPagePrivateState,
  applyInternalPageTheme,
  registerInternalPageThemeBootstrap,
} from '@renderer/lib/internal-pages/theme'
import { installSolCoreSurfaceBrowserShellShim } from '@renderer/features/sol-core-surfaces/browser-shell-shim'
import { ProjectGitDiffPanel } from '@renderer/features/project-git/diff/components/project-git-diff-panel'
import { turnFilesFromValue } from '@renderer/features/project-git/diff/lib/project-git-diff-dock-state'
import type { ProjectGitDiffTurnFile } from '@renderer/features/project-git/diff/lib/project-git-diff-panel-types'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()
registerInternalPageThemeBootstrap()
installSolCoreSurfaceBrowserShellShim()

const PROJECT_GIT_DIFF_DEBUG_ENABLED =
  import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1' ||
  import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_DIFF_DEBUG === '1'

function toMessageRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function normalizedNullableString(value: unknown): string | null {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized || null
}

function logDiffsPageDebug(event: string, details: Record<string, unknown> = {}) {
  if (!PROJECT_GIT_DIFF_DEBUG_ENABLED) return
  console.info('[project-git:diff-debug]', event, {
    href: window.location.href,
    hasContentViewPage: Boolean(window.contentViewPage),
    ...details,
  })
}

function useInternalPageAppearanceBridge() {
  React.useEffect(() => {
    const bridge = window.contentViewPage
    if (!bridge) return undefined
    const offTheme = bridge.onMessage('theme:changed', (rawPayload) => {
      const payload = rawPayload as { theme?: unknown }
      if (payload.theme === 'light' || payload.theme === 'dark') {
        applyInternalPageTheme(payload.theme)
      }
    })
    const offProfiles = bridge.onMessage('profiles:updated', (rawPayload) => {
      const payload = rawPayload as { offTheRecord?: unknown }
      applyInternalPagePrivateState(payload.offTheRecord === true)
    })
    return () => {
      offTheme()
      offProfiles()
    }
  }, [])
}

function DiffsPage() {
  useInternalPageAppearanceBridge()
  const payload = React.useMemo(() => parseProjectGitDiffPageUrl(window.location.href), [])
  const initialTurnFiles = React.useMemo(
    () => turnFilesFromValue(payload?.turnFiles ?? null),
    [payload],
  )
  const [turnFiles, setTurnFiles] = React.useState<ProjectGitDiffTurnFile[]>(initialTurnFiles)
  React.useEffect(() => {
    logDiffsPageDebug('page:mounted', {
      parsed: Boolean(payload),
      projectPath: payload?.projectPath ?? null,
      projectLabel: payload?.projectLabel ?? null,
      mode: payload?.mode ?? null,
      baseBranch: payload?.baseBranch ?? null,
      turnId: payload?.turnId ?? null,
      turnFileCount: initialTurnFiles.length,
    })
  }, [initialTurnFiles.length, payload])
  React.useEffect(() => {
    const bridge = window.contentViewPage
    if (!bridge || !payload) return undefined
    return bridge.onMessage(PROJECT_GIT_DIFF_SET_TURN_FILES_CHANNEL, (rawMessage) => {
      const message = toMessageRecord(rawMessage)
      const projectPath = normalizedNullableString(message.projectPath)
      const turnId = normalizedNullableString(message.turnId)
      if (projectPath !== payload.projectPath) return
      if (turnId !== (payload.turnId ?? null)) return
      const files = turnFilesFromValue(message.files as ProjectGitDiffTurnFile[] | null | undefined)
      logDiffsPageDebug('page:turn-files-received', {
        projectPath,
        turnId,
        fileCount: files.length,
      })
      setTurnFiles(files)
    })
  }, [payload])
  const handleSelectionChange = React.useCallback((selection: { mode: 'branch' | 'staged' | 'unstaged'; baseBranch: string | null }) => {
    if (!payload || payload.turnId) return
    const nextUrl = buildSolCoreProjectGitDiffPageUrl({
      ...payload,
      mode: selection.mode,
      baseBranch: selection.baseBranch,
    })
    if (nextUrl && nextUrl !== window.location.href) {
      window.history.replaceState(null, '', nextUrl)
    }
  }, [payload])
  if (!payload) {
    return (
      <section className="flex h-full items-center justify-center bg-white text-sm text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        No project diff selected.
      </section>
    )
  }

  return (
    <section className="h-full min-h-0 bg-white dark:bg-neutral-950">
      <ProjectGitDiffPanel
        projectPath={payload.projectPath}
        projectLabel={payload.projectLabel}
        initialFilePath={payload.initialFilePath}
        initialDiffMode={payload.mode}
        initialBaseBranch={payload.baseBranch}
        turnId={payload.turnId}
        turnFiles={turnFiles}
        onClose={() => {}}
        onSelectionChange={handleSelectionChange}
      />
    </section>
  )
}

const rootElement = document.getElementById('app')
if (!rootElement) throw new Error('Missing diffs app root')
createRoot(rootElement).render(
  <SentryErrorBoundary boundaryName="diffs-internal-page">
    <DiffsPage />
  </SentryErrorBoundary>,
)
