import React from 'react'
import { encodeGroupId, encodeTabId } from '@sandbox-technologies/radius-cli/protocol'

import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import {
  normalizeProjectRootPath,
  projectIdForRootPath,
  projectLabelForRootPath,
} from '@renderer/features/chat/lib/chat-project-domain'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import type {
  BrowserShellWorkspaceRecord,
  BrowserShellWorktreeCreationDebugScenario,
} from '@shared/worktrees/contracts'

const WORKTREE_CREATION_DEBUG_STORAGE_KEY = 'radius:worktree-creation-debug-scenario'
const WORKTREE_CREATION_DEBUG_ENABLED = import.meta.env?.DEV === true
const WORKTREE_CREATION_DEBUG_SCENARIOS: ReadonlyArray<{
  label: string
  value: BrowserShellWorktreeCreationDebugScenario
}> = [
  { label: 'Normal', value: 'normal' },
  { label: 'Slow success (8s)', value: 'slow-success' },
  { label: 'Fail before tab', value: 'fail-before-prepared' },
  { label: 'Fail while preparing', value: 'fail-after-prepared' },
  { label: 'Preview failed state', value: 'preview-failed-state' },
  { label: 'Fail after checkout', value: 'fail-after-checkout' },
  { label: 'Fail setup', value: 'fail-setup' },
]

function readWorktreeCreationDebugScenario(): BrowserShellWorktreeCreationDebugScenario {
  if (!WORKTREE_CREATION_DEBUG_ENABLED) return 'normal'
  const stored = window.localStorage.getItem(WORKTREE_CREATION_DEBUG_STORAGE_KEY)
  return WORKTREE_CREATION_DEBUG_SCENARIOS.some((option) => option.value === stored)
    ? stored as BrowserShellWorktreeCreationDebugScenario
    : 'normal'
}

function WorktreeCreationDebugControl() {
  const [scenario, setScenario] = React.useState(readWorktreeCreationDebugScenario)

  if (!WORKTREE_CREATION_DEBUG_ENABLED) return null
  return (
    <label style={{
      position: 'fixed',
      right: 12,
      bottom: 12,
      zIndex: 2_147_483_000,
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '7px 9px',
      border: '1px solid rgb(127 127 127 / 35%)',
      borderRadius: 8,
      background: 'rgb(30 30 30 / 92%)',
      color: 'white',
      font: '12px system-ui',
      boxShadow: '0 4px 18px rgb(0 0 0 / 30%)',
    }}>
      <span>Worktree debug</span>
      <select
        aria-label="Worktree creation debug scenario"
        value={scenario}
        onChange={(event) => {
          const nextScenario = event.currentTarget.value as BrowserShellWorktreeCreationDebugScenario
          window.localStorage.setItem(WORKTREE_CREATION_DEBUG_STORAGE_KEY, nextScenario)
          setScenario(nextScenario)
        }}
      >
        {WORKTREE_CREATION_DEBUG_SCENARIOS.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  )
}

function worktreeNameKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

// Suggest "<project>_2", incrementing the suffix until the nickname is free.
// Worktree nicknames are globally unique, so we compare against every existing
// worktree label; the main process still enforces this authoritatively.
function defaultWorktreeName(projectLabel: string, takenLabels: ReadonlySet<string>): string {
  const base = projectLabel.trim() || 'worktree'
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}_${suffix}`
    if (!takenLabels.has(worktreeNameKey(candidate))) return candidate
  }
}

export type OpenedWorktreeWorkspaceTab = {
  groupId: string | null
  tabId: number
}

export type WorktreeCreationSource = {
  label?: string | null
  rootPath: string
}

export type WorktreeWorkspaceOpenOptions = {
  projectGroupPlacement?: {
    groupIds: readonly string[]
  }
}

type CreateWorktreeOptions = {
  promptForName?: boolean
  onWorkspaceOpened?: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
  ) => void
} & WorktreeWorkspaceOpenOptions

type UseWorktreeDialogsOptions = {
  openWorkspaceTab: (
    workspace: BrowserShellWorkspaceRecord,
    options?: WorktreeWorkspaceOpenOptions,
  ) => Promise<OpenedWorktreeWorkspaceTab | null>
  onWorktreeCreationFailed: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
    options?: { preserveTab?: boolean },
  ) => void
  onWorktreeReady: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
  ) => void
  onWorktreeDeleted: (groupId: string, rootPath: string) => void
  projectsById: Record<string, ProjectRecord>
  tabExtrasById: Record<number, BrowserShellTabExtras | undefined>
}

type UseWorktreeDialogsResult = {
  createWorktreeFromProjectGroup: (group: TabGroup) => void
  createWorktreeFromProjectSource: (
    source: WorktreeCreationSource,
    options?: CreateWorktreeOptions,
  ) => void
  creatingWorktreeRootPath: string | null
  deleteWorktreeFromProjectGroup: (group: TabGroup) => void
  /** Reserved for renderer-owned dialogs that still need provider-root placement. */
  worktreeDialogs: React.ReactNode
}

/**
 * Owns the "Create Worktree" and "Delete Worktree" flows for project groups:
 * the worktree IPC calls, naming defaults, and delete confirmation response
 * handling. Workspace-tab opening/deletion is injected by the tabs provider so
 * tab grouping, recent-workspace updates, and focus policy stay in one renderer
 * orchestration path.
 */
export function useWorktreeDialogs({
  openWorkspaceTab,
  onWorktreeCreationFailed,
  onWorktreeReady,
  onWorktreeDeleted,
  projectsById,
  tabExtrasById,
}: UseWorktreeDialogsOptions): UseWorktreeDialogsResult {
  const worktreeDialogPendingRef = React.useRef(false)
  const [creatingWorktreeRootPath, setCreatingWorktreeRootPath] = React.useState<string | null>(null)

  const createWorktreeFromProjectSource = React.useCallback((
    source: WorktreeCreationSource,
    options?: CreateWorktreeOptions,
  ) => {
    const sourceProjectPath = normalizeProjectRootPath(source.rootPath)
    if (!sourceProjectPath) return
    if (worktreeDialogPendingRef.current) return
    worktreeDialogPendingRef.current = true
    setCreatingWorktreeRootPath(sourceProjectPath)

    const baseLabel = source.label?.trim() || projectLabelForRootPath(sourceProjectPath)
    void (async () => {
      const requestId = crypto.randomUUID()
      const debugScenario = readWorktreeCreationDebugScenario()
      const debugRequest = debugScenario === 'normal' ? {} : { debugScenario }
      let preparedWorkspace: BrowserShellWorkspaceRecord | null = null
      let openedWorkspacePromise: Promise<OpenedWorktreeWorkspaceTab | null> | null = null
      const openWorkspaceOnce = (workspace: BrowserShellWorkspaceRecord) => {
        preparedWorkspace ??= workspace
        openedWorkspacePromise ??= openWorkspaceTab(workspace, {
          projectGroupPlacement: options?.projectGroupPlacement,
        })
        return openedWorkspacePromise
      }
      const closePreparedWorkspace = async () => {
        if (!openedWorkspacePromise || !preparedWorkspace) return
        const openedWorkspace = await openedWorkspacePromise
        if (openedWorkspace) {
          onWorktreeCreationFailed(openedWorkspace, preparedWorkspace, {
            preserveTab: debugScenario === 'preview-failed-state',
          })
        }
      }
      const stopListeningForPreparedWorktree = window.browserShell.worktrees.onCreationPrepared((payload) => {
        if (payload.requestId !== requestId) return
        void openWorkspaceOnce(payload.workspace)
      })
      try {
        let takenLabels = new Set<string>()
        try {
          const response = await window.browserShell.worktrees.list()
          if (response.success) {
            takenLabels = new Set(response.worktrees.map((worktree) => worktreeNameKey(worktree.label)))
          }
        } catch {
          // Best-effort: fall back to the base suffix if listing fails. The main
          // process still rejects a duplicate nickname on create.
        }

        const protectedRootPaths = Array.from(new Set([
          sourceProjectPath,
          ...Object.values(tabExtrasById)
            .map((extras) => extras?.projectPath)
            .filter((projectPath): projectPath is string => Boolean(projectPath)),
        ]))

        const promptForName = options?.promptForName !== false
        let defaultLabel = defaultWorktreeName(baseLabel, takenLabels)
        const response = promptForName
          ? await window.browserShell.worktrees.createWithDialog({
              requestId,
              ...debugRequest,
              sourceProjectPath,
              defaultLabel,
              startingState: 'head',
              protectedRootPaths,
            })
          : await (async () => {
              for (let attempt = 0; attempt < 5; attempt += 1) {
                const createResponse = await window.browserShell.worktrees.create({
                  requestId,
                  ...debugRequest,
                  sourceProjectPath,
                  label: defaultLabel,
                  startingState: 'head',
                  protectedRootPaths,
                  showErrorDialog: true,
                  suppressErrorDialogTypes: ['duplicate-label'],
                })
                if (createResponse.success) return createResponse
                if (createResponse.errorType !== 'duplicate-label') return createResponse
                takenLabels.add(worktreeNameKey(defaultLabel))
                defaultLabel = defaultWorktreeName(baseLabel, takenLabels)
              }
              return window.browserShell.worktrees.create({
                requestId,
                ...debugRequest,
                sourceProjectPath,
                label: defaultLabel,
                startingState: 'head',
                protectedRootPaths,
                showErrorDialog: true,
              })
            })()
        if (!response.success) {
          await closePreparedWorkspace()
          if (response.errorType !== 'cancelled') {
            console.warn('[worktrees] failed to create worktree:', response.error)
          }
          return
        }

        const result = await openWorkspaceOnce(response.workspace)
        if (result === null) {
          console.warn('[worktrees] worktree was created, but Radius could not open a tab for it.')
          return
        }
        onWorktreeReady(result, response.workspace)
        try {
          const setupResponse = await window.browserShell.worktrees.runSetup({
            workspaceId: response.workspace.id,
            rootPath: response.workspace.rootPath,
            ...(debugScenario === 'fail-setup' ? { debugForceFailure: true } : {}),
            automationContext: {
              ...(result.groupId ? { groupId: encodeGroupId(result.groupId) } : {}),
              tabId: encodeTabId(result.tabId),
            },
          })
          if (!setupResponse.success) {
            console.warn('[worktrees] worktree was created, but setup could not start:', setupResponse.error)
          }
        } catch (error) {
          console.warn('[worktrees] worktree was created, but setup could not start:', error)
        }
        options?.onWorkspaceOpened?.(result, response.workspace)
      } catch (error: unknown) {
        await closePreparedWorkspace().catch((closeError: unknown) => {
          console.warn('[worktrees] failed to close an incomplete worktree tab:', closeError)
        })
        console.warn('[worktrees] failed to create worktree:', error)
      } finally {
        stopListeningForPreparedWorktree()
        worktreeDialogPendingRef.current = false
        setCreatingWorktreeRootPath(null)
      }
    })()
  }, [onWorktreeCreationFailed, onWorktreeReady, openWorkspaceTab, tabExtrasById])

  const createWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath) return

    const sourceProjectPath = project.kind === 'worktree' && project.sourceProjectPath
      ? project.sourceProjectPath
      : project.rootPath
    const sourceProject = projectsById[projectIdForRootPath(sourceProjectPath)]
    createWorktreeFromProjectSource({
      rootPath: sourceProjectPath,
      label: sourceProject?.label ?? project.label ?? group.name,
    })
  }, [createWorktreeFromProjectSource, projectsById])

  const deleteWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath || project.kind !== 'worktree') return
    if (worktreeDialogPendingRef.current) return
    worktreeDialogPendingRef.current = true

    const groupId = group.id
    const rootPath = project.rootPath
    void (async () => {
      try {
        const response = await window.browserShell.worktrees.deleteWithConfirmation({
          workspaceId: project.workspaceId,
          rootPath,
          label: group.name || project.label,
        })
        if (!response.success) {
          if (response.errorType !== 'cancelled') {
            console.warn('[worktrees] failed to delete worktree:', response.error)
          }
          return
        }
        onWorktreeDeleted(groupId, rootPath)
      } catch (error: unknown) {
        console.warn('[worktrees] failed to delete worktree:', error)
      } finally {
        worktreeDialogPendingRef.current = false
      }
    })()
  }, [onWorktreeDeleted, projectsById])

  const worktreeDialogs = <WorktreeCreationDebugControl />

  return {
    createWorktreeFromProjectGroup,
    createWorktreeFromProjectSource,
    creatingWorktreeRootPath,
    deleteWorktreeFromProjectGroup,
    worktreeDialogs,
  }
}
