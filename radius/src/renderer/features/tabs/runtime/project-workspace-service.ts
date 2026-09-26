import { encodeGroupId, encodeTabId } from '@sandbox-technologies/radius-cli/protocol'

import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import {
  normalizeProjectRootPath,
  projectIdForRootPath,
  projectLabelForRootPath,
} from '@renderer/features/chat/lib/chat-project-domain'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserTab } from '@renderer/features/tabs/runtime/browser-tab-model'
import type { WorkspaceGroupRenameOutcome } from '@renderer/features/tabs/workspace/tab-workspace-model'
import {
  browserShellMetadataWithTabExtras,
  browserShellTabExtrasStore,
  type BrowserShellTabExtras,
} from '@renderer/features/tabs/state/tab-extras-store'
import type {
  BrowserShellCreateWorktreeRequest,
  BrowserShellCreateWorktreeResponse,
  BrowserShellCreateWorktreeWithDialogRequest,
  BrowserShellCreateWorktreeWithDialogResponse,
  BrowserShellDeleteWorktreeWithConfirmationRequest,
  BrowserShellDeleteWorktreeWithConfirmationResponse,
  BrowserShellListWorktreesResponse,
  BrowserShellRenameWorktreeRequest,
  BrowserShellRenameWorktreeResponse,
  BrowserShellWorkspaceRecord,
  BrowserShellWorktreeSetupRequest,
  BrowserShellWorktreeSetupResponse,
} from '@shared/worktrees/contracts'
import {
  projectCommandErrorMessage,
  type CreatedWorktreeCommandValue,
  type ProjectWorkspaceCommandResult,
  type RenamedWorktreeCommandValue,
} from './project-workspace-command'
import {
  rendererProjectTabBindingService,
  type ProjectTabBindingPublisher,
} from './project-tab-binding-service'

let nextWorktreeRenameOperationSequence = 1

function nextWorktreeRenameOperationId(workspaceId: string): string {
  const sequence = nextWorktreeRenameOperationSequence++
  return `renderer.worktree-rename:${workspaceId}:${Date.now()}:${sequence}`
}

function worktreeNameKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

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

export type CreateWorktreeOptions = {
  promptForName?: boolean
  onWorkspaceOpened?: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
  ) => void
} & WorktreeWorkspaceOpenOptions

export interface RendererProjectWorkspaceContext {
  commitNativeWorktreeRename: (input: {
    groupId: string
    name: string
    operationId: string
    tabMetadata: readonly { tabId: number; metadata: unknown }[]
  }) => Promise<WorkspaceGroupRenameOutcome | null>
  openWorkspaceTab: (
    workspace: BrowserShellWorkspaceRecord,
    options?: WorktreeWorkspaceOpenOptions,
  ) => Promise<OpenedWorktreeWorkspaceTab | null>
  onWorktreeDeleted: (groupId: string, rootPath: string) => Promise<void> | void
  projectsById: Record<string, ProjectRecord>
  tabExtrasById: Record<number, BrowserShellTabExtras | undefined>
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
}

export interface RendererProjectWorkspaceHost {
  create: (request: BrowserShellCreateWorktreeRequest) => Promise<BrowserShellCreateWorktreeResponse>
  createWithDialog: (
    request: BrowserShellCreateWorktreeWithDialogRequest,
  ) => Promise<BrowserShellCreateWorktreeWithDialogResponse>
  deleteWithConfirmation: (
    request: BrowserShellDeleteWorktreeWithConfirmationRequest,
  ) => Promise<BrowserShellDeleteWorktreeWithConfirmationResponse>
  list: () => Promise<BrowserShellListWorktreesResponse>
  rename: (request: BrowserShellRenameWorktreeRequest) => Promise<BrowserShellRenameWorktreeResponse>
  runSetup: (request: BrowserShellWorktreeSetupRequest) => Promise<BrowserShellWorktreeSetupResponse>
}

export interface RendererProjectWorkspaceSnapshot {
  creatingWorktreeRootPath: string | null
}

export function createWindowRendererProjectWorkspaceHost(): RendererProjectWorkspaceHost {
  return {
    create: (request) => window.browserShell.worktrees.create(request),
    createWithDialog: (request) => window.browserShell.worktrees.createWithDialog(request),
    deleteWithConfirmation: (request) => (
      window.browserShell.worktrees.deleteWithConfirmation(request)
    ),
    list: () => window.browserShell.worktrees.list(),
    rename: (request) => window.browserShell.worktrees.rename(request),
    runSetup: (request) => window.browserShell.worktrees.runSetup(request),
  }
}

/**
 * Framework-independent project/worktree operation coordinator.
 * Main owns durable worktree records, Electron owns tab/group commits, and the
 * binding publisher owns the framework-independent product projection.
 */
export class RendererProjectWorkspaceService {
  private pending = false
  private snapshot: RendererProjectWorkspaceSnapshot = {
    creatingWorktreeRootPath: null,
  }
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly getContext: () => RendererProjectWorkspaceContext,
    private readonly host: RendererProjectWorkspaceHost,
    private readonly bindings: ProjectTabBindingPublisher = rendererProjectTabBindingService,
  ) {}

  readonly getSnapshot = (): RendererProjectWorkspaceSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly createFromSource = async (
    source: WorktreeCreationSource,
    options?: CreateWorktreeOptions,
  ): Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>> => {
    const sourceProjectPath = normalizeProjectRootPath(source.rootPath)
    if (!sourceProjectPath) {
      return { status: 'rejected', message: 'The project path is invalid.' }
    }
    if (this.pending) {
      return { status: 'rejected', message: 'Another worktree operation is already in progress.' }
    }
    this.pending = true
    this.setCreatingWorktreeRootPath(sourceProjectPath)

    const baseLabel = source.label?.trim() || projectLabelForRootPath(sourceProjectPath)
    try {
      let takenLabels = new Set<string>()
      try {
        const response = await this.host.list()
        if (response.success) {
          takenLabels = new Set(response.worktrees.map((worktree) => worktreeNameKey(worktree.label)))
        }
      } catch {
        // Best effort. Main still rejects duplicate labels authoritatively.
      }

      const context = this.getContext()
      const protectedRootPaths = Array.from(new Set([
        sourceProjectPath,
        ...Object.values(context.tabExtrasById)
          .map((extras) => extras?.projectPath)
          .filter((projectPath): projectPath is string => Boolean(projectPath)),
      ]))

      const promptForName = options?.promptForName !== false
      let defaultLabel = defaultWorktreeName(baseLabel, takenLabels)
      const response = promptForName
        ? await this.host.createWithDialog({
            sourceProjectPath,
            defaultLabel,
            startingState: 'head',
            protectedRootPaths,
          })
        : await (async () => {
            for (let attempt = 0; attempt < 5; attempt += 1) {
              const createResponse = await this.host.create({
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
            return this.host.create({
              sourceProjectPath,
              label: defaultLabel,
              startingState: 'head',
              protectedRootPaths,
              showErrorDialog: true,
            })
          })()
      if (!response.success) {
        if (response.errorType === 'cancelled') return { status: 'cancelled' }
        console.warn('[worktrees] failed to create worktree:', response.error)
        return { status: 'rejected', message: response.error }
      }

      const currentContext = this.getContext()
      const result = await currentContext.openWorkspaceTab(response.workspace, {
        projectGroupPlacement: options?.projectGroupPlacement,
      })
      if (result === null) {
        const warning = 'The worktree was created, but Radius could not open a tab for it.'
        console.warn(`[worktrees] ${warning}`)
        return {
          status: 'completed',
          value: { workspaceId: response.workspace.id, setupStarted: false },
          warning,
        }
      }

      let setupStarted = false
      let warning: string | undefined
      try {
        const setupResponse = await this.host.runSetup({
          workspaceId: response.workspace.id,
          rootPath: response.workspace.rootPath,
          automationContext: {
            ...(result.groupId ? { groupId: encodeGroupId(result.groupId) } : {}),
            tabId: encodeTabId(result.tabId),
          },
        })
        setupStarted = setupResponse.success
        if (!setupResponse.success) {
          warning = `The worktree was created, but setup could not start: ${setupResponse.error}`
          console.warn('[worktrees] worktree was created, but setup could not start:', setupResponse.error)
        }
      } catch (error) {
        warning = `The worktree was created, but setup could not start: ${projectCommandErrorMessage(error)}`
        console.warn('[worktrees] worktree was created, but setup could not start:', error)
      }
      options?.onWorkspaceOpened?.(result, response.workspace)
      return {
        status: 'completed',
        value: {
          workspaceId: response.workspace.id,
          tabId: result.tabId,
          groupId: result.groupId,
          setupStarted,
        },
        ...(warning ? { warning } : {}),
      }
    } catch (error: unknown) {
      const message = projectCommandErrorMessage(error)
      console.warn('[worktrees] failed to create worktree:', error)
      return { status: 'rejected', message }
    } finally {
      this.pending = false
      this.setCreatingWorktreeRootPath(null)
    }
  }

  readonly createFromGroup = async (
    group: TabGroup,
  ): Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>> => {
    const { projectsById } = this.getContext()
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath) {
      return { status: 'rejected', message: 'The project for this tab group no longer exists.' }
    }

    const sourceProjectPath = project.kind === 'worktree' && project.sourceProjectPath
      ? project.sourceProjectPath
      : project.rootPath
    const sourceProject = projectsById[projectIdForRootPath(sourceProjectPath)]
    return this.createFromSource({
      rootPath: sourceProjectPath,
      label: sourceProject?.label ?? project.label ?? group.name,
    })
  }

  readonly renameGroup = async (
    group: TabGroup,
    requestedName: string,
  ): Promise<ProjectWorkspaceCommandResult<RenamedWorktreeCommandValue>> => {
    const name = requestedName.trim()
    if (!name) return { status: 'rejected', message: 'A worktree name is required.' }

    const initialContext = this.getContext()
    const project = group.projectId ? initialContext.projectsById[group.projectId] : null
    if (!project?.rootPath || project.kind !== 'worktree') {
      return { status: 'rejected', message: 'The worktree for this tab group no longer exists.' }
    }
    if (this.pending) {
      return { status: 'rejected', message: 'Another worktree operation is already in progress.' }
    }
    this.pending = true

    try {
      const response = await this.host.rename({
        workspaceId: project.workspaceId,
        rootPath: project.rootPath,
        label: name,
      })
      if (!response.success) {
        console.warn('[worktrees] failed to rename worktree:', response.error)
        return { status: 'rejected', message: response.error }
      }

      const workspace = response.workspace
      const currentContext = this.getContext()
      const currentGroup = currentContext.tabGroups.find((candidate) => candidate.id === group.id)
        ?? currentContext.tabGroups.find((candidate) => {
          if (!candidate.projectId) return false
          const candidateProject = currentContext.projectsById[candidate.projectId]
          return candidateProject?.workspaceId === workspace.id
            || (
              Boolean(candidateProject?.rootPath)
              && normalizeProjectRootPath(candidateProject?.rootPath ?? '') === workspace.rootPath
            )
        })
        ?? null

      if (!currentGroup) {
        try {
          this.bindings.rename([], workspace)
        } catch (error) {
          return {
            status: 'completed',
            value: {
              workspaceId: workspace.id,
              groupId: null,
              nativeCommitted: false,
              tabIds: [],
            },
            warning: `The worktree was renamed, but Radius metadata could not be updated: ${projectCommandErrorMessage(error)}`,
          }
        }
        return {
          status: 'completed',
          value: {
            workspaceId: workspace.id,
            groupId: null,
            nativeCommitted: false,
            tabIds: [],
          },
        }
      }

      const affectedTabIds = new Set(currentGroup.tabIds)
      for (const [tabIdText, extras] of Object.entries(currentContext.tabExtrasById)) {
        if (
          extras?.workspaceId === workspace.id
          || (
            Boolean(extras?.projectPath)
            && normalizeProjectRootPath(extras?.projectPath ?? '') === workspace.rootPath
          )
        ) {
          const tabId = Number(tabIdText)
          if (Number.isFinite(tabId)) affectedTabIds.add(tabId)
        }
      }
      const tabMetadata = currentContext.tabs
        .filter((tab) => affectedTabIds.has(tab.tabId))
        .map((tab) => {
          const currentExtras = browserShellTabExtrasStore.getExtras(tab.tabId)
            ?? currentContext.tabExtrasById[tab.tabId]
            ?? {}
          const nextExtras: BrowserShellTabExtras = {
            ...currentExtras,
            projectPath: workspace.rootPath,
            projectLabel: workspace.label,
            persistenceRootPath: workspace.rootPath,
            workspaceKind: workspace.kind,
            workspaceId: workspace.id,
            sourceProjectPath: workspace.sourceProjectPath,
          }
          return {
            tabId: tab.tabId,
            metadata: browserShellMetadataWithTabExtras(
              tab.metadata,
              nextExtras,
              tab.pinned,
              currentGroup.id,
            ),
          }
        })

      const committed = await currentContext.commitNativeWorktreeRename({
        groupId: currentGroup.id,
        name: workspace.label,
        operationId: nextWorktreeRenameOperationId(workspace.id),
        tabMetadata,
      })
      if (!committed) {
        return {
          status: 'completed',
          value: {
            workspaceId: workspace.id,
            groupId: currentGroup.id,
            nativeCommitted: false,
            tabIds: tabMetadata.map((entry) => entry.tabId),
          },
          warning: 'The worktree was renamed, but its native tab group could not be updated.',
        }
      }

      try {
        this.bindings.rename(tabMetadata.map((entry) => entry.tabId), workspace)
      } catch (error) {
        return {
          status: 'completed',
          value: {
            acceptedLayoutRevision: committed.nativeResult.acceptedLayoutRevision,
            acceptedRevision: committed.nativeResult.acceptedRevision,
            workspaceId: workspace.id,
            groupId: currentGroup.id,
            nativeCommitted: true,
            tabIds: tabMetadata.map((entry) => entry.tabId),
          },
          warning: `The worktree and native tab group were renamed, but Radius metadata could not be updated: ${projectCommandErrorMessage(error)}`,
        }
      }

      return {
        status: 'completed',
        value: {
          acceptedLayoutRevision: committed.nativeResult.acceptedLayoutRevision,
          acceptedRevision: committed.nativeResult.acceptedRevision,
          workspaceId: workspace.id,
          groupId: currentGroup.id,
          nativeCommitted: true,
          tabIds: tabMetadata.map((entry) => entry.tabId),
        },
      }
    } catch (error: unknown) {
      const message = projectCommandErrorMessage(error)
      console.warn('[worktrees] failed to rename worktree:', error)
      return { status: 'rejected', message }
    } finally {
      this.pending = false
    }
  }

  readonly deleteFromGroup = async (
    group: TabGroup,
  ): Promise<ProjectWorkspaceCommandResult> => {
    const { projectsById } = this.getContext()
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath || project.kind !== 'worktree') {
      return { status: 'rejected', message: 'The worktree for this tab group no longer exists.' }
    }
    if (this.pending) {
      return { status: 'rejected', message: 'Another worktree operation is already in progress.' }
    }
    this.pending = true

    const groupId = group.id
    const rootPath = project.rootPath
    try {
      const response = await this.host.deleteWithConfirmation({
        workspaceId: project.workspaceId,
        rootPath,
        label: group.name || project.label,
      })
      if (!response.success && response.errorType !== 'not-found') {
        if (response.errorType === 'cancelled') return { status: 'cancelled' }
        console.warn('[worktrees] failed to delete worktree:', response.error)
        return { status: 'rejected', message: response.error }
      }
      try {
        await this.getContext().onWorktreeDeleted(groupId, rootPath)
        return { status: 'completed', value: undefined }
      } catch (error) {
        const warning = `The worktree was deleted, but its tabs could not be closed: ${projectCommandErrorMessage(error)}`
        console.warn('[worktrees] failed to close deleted worktree tabs:', error)
        return { status: 'completed', value: undefined, warning }
      }
    } catch (error: unknown) {
      const message = projectCommandErrorMessage(error)
      console.warn('[worktrees] failed to delete worktree:', error)
      return { status: 'rejected', message }
    } finally {
      this.pending = false
    }
  }

  private setCreatingWorktreeRootPath(rootPath: string | null): void {
    if (this.snapshot.creatingWorktreeRootPath === rootPath) return
    this.snapshot = { creatingWorktreeRootPath: rootPath }
    for (const listener of this.listeners) listener()
  }
}
