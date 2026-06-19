import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'

import { buildSolCoreProjectGitDiffPageUrl, parseProjectGitDiffPageUrl } from '@shared/internal-pages/urls'
import {
  applyInternalPagePrivateState,
  applyInternalPageTheme,
  registerInternalPageThemeBootstrap,
} from '@renderer/lib/internal-pages/theme'
import { installSolCoreSurfaceBrowserShellShim } from '@renderer/features/sol-core-surfaces/browser-shell-shim'
import { ProjectGitDiffPanel } from '@renderer/features/project-git/diff/components/project-git-diff-panel'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()
registerInternalPageThemeBootstrap()
installSolCoreSurfaceBrowserShellShim()

const EMPTY_TURN_FILES = []

function logDiffsPageDebug(event: string, details: Record<string, unknown> = {}) {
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
  React.useEffect(() => {
    logDiffsPageDebug('page:mounted', {
      parsed: Boolean(payload),
      projectPath: payload?.projectPath ?? null,
      projectLabel: payload?.projectLabel ?? null,
      mode: payload?.mode ?? null,
      baseBranch: payload?.baseBranch ?? null,
      turnId: payload?.turnId ?? null,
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
        turnFiles={EMPTY_TURN_FILES}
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
