/**
 * Consolidated outbound bridge from the host renderer to the active
 * newtab content view. Replaces the per-feature bridges that previously
 * mirrored skills, recent projects, default chat agent, and project
 * attachment individually:
 *
 *   - useNewtabSkillsBridge
 *   - useNewtabDefaultAgentBridge
 *   - useNewtabProjectAttachmentBridge
 *   - recent-projects pushes inside useNewtabAttachProjectSubscription
 *
 * Each of those owned its own load + push + retry + `newtab:ready`
 * resubscribe. The shared lifecycle now lives in
 * {@link usePushSnapshotOnChange} below, and every backing source plugs
 * into one of two consolidated payloads:
 *
 *   - {@link NewtabGlobalSnapshot} — app-wide state (skills,
 *     recentProjects, defaultRuntimeSelection, model catalogs). Identical
 *     for every mounted newtab webContents.
 *   - {@link NewtabTabSnapshot} — bound-tab state (projectAttachment).
 *     Fires only when the active newtab's `tabExtras` slice changes.
 *
 * Project-git status keeps its dedicated `project-branches:updated`
 * channel because the branch checkout / commit flow round-trips a
 * `requestId` the snapshot model can't preserve cleanly.
 */

import * as React from 'react'

import { encodeGroupId } from '@sandbox-technologies/radius-cli/protocol'
import type {
  NewtabGlobalSnapshot,
  NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/chat'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import { resolveInitialRuntimeSelection } from '@renderer/features/chat/runtime/browser-shell-runtime-selection'
import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import {
  archivedProjectsStore,
  recentProjectsStore,
} from '@renderer/features/tabs/state/recent-projects-store'
import { skillsStore } from '@renderer/features/skills/state/skills-store'
import { useSettingsPreferencesSnapshot } from '@renderer/features/settings/state/settings-preferences-store'
import {
  postGlobalSnapshotToNewtabPage,
  postTabSnapshotToNewtabPage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import type { WebContentsHandle } from '../runtime/tab-manager'

/**
 * Retry delays used on mount-like events so the freshly-mounted newtab
 * page picks up the payload even if the contentview bridge is not yet
 * wired. Mount-like events are:
 *
 *   - The bound `activeWebContents` changes (a new newtab tab became
 *     active or replaced the previous one).
 *   - The page announces `newtab:ready` (initial mount or reload).
 *
 * Steady-state payload changes (e.g. a new recent project entered the
 * store) push once with no retries, because the page is already wired
 * by definition.
 */
const PUSH_RETRY_DELAYS_MS = [100, 500, 1_500] as const

/**
 * Retry delivery using the latest payload, never the snapshot captured when
 * readiness was announced. Returns a disposer that cancels every pending retry —
 * call it on effect cleanup so a new payload doesn't pile new timers on
 * top of the previous ones.
 */
function scheduleMountRetries(
  pushLatest: () => void,
): () => void {
  const timeoutIds = PUSH_RETRY_DELAYS_MS.map((delay) =>
    window.setTimeout(pushLatest, delay),
  )
  return () => {
    for (const id of timeoutIds) window.clearTimeout(id)
  }
}

type SnapshotPushFn<TPayload> = (wc: NewtabHostWebContents, payload: TPayload) => void

/**
 * Push `payload` to `activeWebContents` on every change. Mount-like
 * transitions (the bound webContents itself changes, or the page
 * announces `newtab:ready`) push immediately AND schedule the retry
 * triplet to cover the contentview's brief post-mount window. Pure
 * payload changes against the same webContents push once with no
 * retries — the page is already wired so the retries would just churn.
 */
export function usePushSnapshotOnChange<TPayload>(
  activeWebContents: WebContentsHandle | null,
  payload: TPayload | null,
  push: SnapshotPushFn<TPayload>,
  getWebContentsById?: (id: number) => WebContentsHandle | null,
): void {
  const prevWcRef = React.useRef<NewtabHostWebContents | null>(null)
  const latestRef = React.useRef({ activeWebContents, payload, getWebContentsById })
  React.useLayoutEffect(() => {
    latestRef.current = { activeWebContents, payload, getWebContentsById }
  }, [activeWebContents, payload, getWebContentsById])

  React.useEffect(() => {
    const wc = activeWebContents as NewtabHostWebContents | null
    if (!wc || payload === null) {
      prevWcRef.current = null
      return
    }
    const isMount = prevWcRef.current !== wc
    prevWcRef.current = wc
    push(wc, payload)
    return isMount ? scheduleMountRetries(() => {
      const latest = latestRef.current
      if (latest.activeWebContents === wc && latest.payload !== null) push(wc, latest.payload)
    }) : undefined
  }, [activeWebContents, payload, push])

  React.useEffect(() => {
    const pendingRetries = new Map<number, () => void>()
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const latest = latestRef.current
      const wc = (latest.activeWebContents?.id === browserTabId
        ? latest.activeWebContents
        : latest.getWebContentsById?.(browserTabId)) as NewtabHostWebContents | null
      if (!wc || latest.payload === null) return
      pendingRetries.get(browserTabId)?.()
      push(wc, latest.payload)
      // `newtab:ready` is a mount-like signal (initial load OR reload)
      // so re-arm the retry triplet. Cancel any in-flight retries from
      // a previous ready event so they don't pile up if ready fires
      // twice in rapid succession (e.g. reload-during-reload).
      pendingRetries.set(browserTabId, scheduleMountRetries(() => {
        const current = latestRef.current
        const target = current.activeWebContents?.id === browserTabId
          ? current.activeWebContents
          : current.getWebContentsById?.(browserTabId)
        if (target && current.payload !== null) push(target as NewtabHostWebContents, current.payload)
      }))
    })
    return () => {
      for (const cancel of pendingRetries.values()) cancel()
      unsubscribe()
    }
  }, [push])
}

/**
 * Build the app-global snapshot, or return `null` when there's no
 * newtab to push it to. The `useSyncExternalStore` hooks have to fire
 * unconditionally (rules of hooks), but we skip the array-map and
 * object-build work when no newtab is bound so the bridge is inert
 * outside its actual context.
 */
function useGlobalSnapshot(
  active: boolean,
  agentAuthStatuses: BrowserShellAgentAuthStatuses | null,
): NewtabGlobalSnapshot | null {
  const skillsState = React.useSyncExternalStore(
    skillsStore.subscribe,
    skillsStore.getSnapshot,
    skillsStore.getSnapshot,
  )
  const recentProjects = React.useSyncExternalStore(
    recentProjectsStore.subscribe,
    recentProjectsStore.getSnapshot,
    recentProjectsStore.getSnapshot,
  )
  const archivedProjects = React.useSyncExternalStore(
    archivedProjectsStore.subscribe,
    archivedProjectsStore.getSnapshot,
    archivedProjectsStore.getSnapshot,
  )
  const settingsPreferences = useSettingsPreferencesSnapshot()
  return React.useMemo<NewtabGlobalSnapshot | null>(
    () => active && settingsPreferences.hydrated
      ? {
          skills: [...skillsState.skills],
          recentProjects: recentProjects.map((entry) => ({
            path: entry.path,
            name: entry.name,
            lastOpened: entry.lastOpened,
            ...(entry.kind ? { kind: entry.kind } : {}),
            ...(entry.branch !== undefined ? { branch: entry.branch } : {}),
            ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
            ...(entry.sourceProjectPath ? { sourceProjectPath: entry.sourceProjectPath } : {}),
            ...(entry.setupStatus ? { setupStatus: entry.setupStatus } : {}),
            ...(entry.worktreeStatus ? { worktreeStatus: entry.worktreeStatus } : {}),
            ...(entry.worktreeOrigin ? { worktreeOrigin: entry.worktreeOrigin } : {}),
          })),
          archivedProjects: archivedProjects.map((entry) => ({
            path: entry.path,
            name: entry.name,
            lastOpened: entry.lastOpened,
            archivedAt: entry.archivedAt,
            ...(entry.kind ? { kind: entry.kind } : {}),
            ...(entry.branch !== undefined ? { branch: entry.branch } : {}),
            ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
            ...(entry.sourceProjectPath ? { sourceProjectPath: entry.sourceProjectPath } : {}),
            ...(entry.setupStatus ? { setupStatus: entry.setupStatus } : {}),
            ...(entry.worktreeStatus ? { worktreeStatus: entry.worktreeStatus } : {}),
            ...(entry.worktreeOrigin ? { worktreeOrigin: entry.worktreeOrigin } : {}),
          })),
          // Resolved here (not on the page) so every internal page seeds from
          // the same declared defaults (~/.radius/settings.toml via the settings
          // payload); the deps below re-resolve on catalog or toml updates.
          defaultRuntimeSelection: resolveInitialRuntimeSelection(settingsPreferences.declaredChatDefaults, {
            agentExecutionMode: 'project',
            agentAuthStatuses,
          }),
          ...(settingsPreferences.declaredChatDefaults?.permissions
            ? { permissions: settingsPreferences.declaredChatDefaults.permissions }
            : {}),
          piRuntimeModelOverrides: settingsPreferences.piRuntimeModelOverrides,
          agentHarnessRuntimeCatalogs: settingsPreferences.agentHarnessRuntimeCatalogs,
          agentHarnessModelCatalogs: settingsPreferences.agentHarnessModelCatalogs,
          ...(agentAuthStatuses ? { agentAuthStatuses } : {}),
        }
      : null,
    [
      active,
      agentAuthStatuses,
      archivedProjects,
      recentProjects,
      settingsPreferences.agentHarnessRuntimeCatalogs,
      settingsPreferences.hydrated,
      settingsPreferences.agentHarnessModelCatalogs,
      settingsPreferences.declaredChatDefaults,
      settingsPreferences.piRuntimeModelOverrides,
      skillsState.skills,
    ],
  )
}

function useTabSnapshot(
  active: boolean,
  activeWebContents: WebContentsHandle | null,
  activeTabExtras: BrowserShellTabExtras | null,
  workspaceGroupId: string | null,
): NewtabTabSnapshot | null {
  const browserTabId = activeWebContents?.id ?? null
  const projectPath = activeTabExtras?.projectPath ?? null
  const projectLabel = activeTabExtras?.projectLabel ?? null
  const workspaceKind = activeTabExtras?.workspaceKind ?? null
  const workspaceId = activeTabExtras?.workspaceId ?? null
  const sourceProjectPath = activeTabExtras?.sourceProjectPath ?? null
  const worktreeStatus = activeTabExtras?.worktreeStatus ?? null
  const worktreeError = activeTabExtras?.worktreeError ?? null
  const worktreeRetrying = activeTabExtras?.worktreeRetrying ?? false
  const automationGroupId = workspaceGroupId ? encodeGroupId(workspaceGroupId) : null

  return React.useMemo<NewtabTabSnapshot | null>(
    () => active
      ? {
          browserTabId,
          automationGroupId,
          projectAttachment: {
            projectPath,
            projectLabel,
            workspaceKind,
            workspaceId,
            sourceProjectPath,
            worktreeStatus,
            worktreeError,
            worktreeRetrying,
          },
        }
      : null,
    [active, automationGroupId, browserTabId, projectLabel, projectPath, sourceProjectPath, workspaceId, workspaceKind, worktreeError, worktreeStatus, worktreeRetrying],
  )
}

export function useNewtabSnapshotBridge(
  activeWebContents: WebContentsHandle | null,
  activeTabExtras: BrowserShellTabExtras | null,
  workspaceGroupId: string | null,
  agentAuthStatuses: BrowserShellAgentAuthStatuses | null,
  getWebContentsById?: (id: number) => WebContentsHandle | null,
): void {
  const active = activeWebContents !== null
  const globalSnapshot = useGlobalSnapshot(active, agentAuthStatuses)
  const tabSnapshot = useTabSnapshot(active, activeWebContents, activeTabExtras, workspaceGroupId)

  usePushSnapshotOnChange(activeWebContents, globalSnapshot, postGlobalSnapshotToNewtabPage, getWebContentsById)
  usePushSnapshotOnChange(activeWebContents, tabSnapshot, postTabSnapshotToNewtabPage)
}
