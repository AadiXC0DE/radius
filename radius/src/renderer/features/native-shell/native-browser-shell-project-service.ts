import { NEWTAB_URL } from '@shared/internal-pages/urls'
import type { BrowserShellChooseProjectResponse } from '@shared/workspaces/add-project'
import type { NativeBrowserShellState } from '@shared/native-shell/contracts'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import {
  type AttachedProjectTabCommandValue,
  projectCommandErrorMessage,
  type CreatedWorktreeCommandValue,
  type ProjectWorkspaceCommandResult,
} from '@renderer/features/tabs/runtime/project-workspace-command'

export interface NativeBrowserShellProjectActions {
  tabGroups: readonly TabGroup[]
  addTab: (url?: string) => Promise<number | null>
  attachProjectToBrowserTabAndGroup: (
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: { workspaceKind?: TabGroup['workspaceKind'] },
  ) => Promise<ProjectWorkspaceCommandResult<AttachedProjectTabCommandValue>>
  createWorktreeFromProjectGroup: (
    group: TabGroup,
  ) => Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>>
  createWorktreeFromProjectSection: (
    section: NativeBrowserShellState['tabSections'][number],
  ) => Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>>
  deleteWorktreeFromProjectGroup: (
    group: TabGroup,
  ) => Promise<ProjectWorkspaceCommandResult>
}

export interface NativeBrowserShellProjectHost {
  /** Asks where the project is: a folder on this Mac, or one standing for a folder on another Mac. */
  chooseProject: () => Promise<BrowserShellChooseProjectResponse>
  /** Withholds sidebar snapshots until the returned release is called. */
  holdSidebar?: () => () => void
}

export function createWindowNativeBrowserShellProjectHost(
  holdSidebar?: () => () => void,
): NativeBrowserShellProjectHost {
  return {
    chooseProject: () => window.browserShell.chooseProject(),
    ...(holdSidebar ? { holdSidebar } : {}),
  }
}

type ProjectOperation = 'add-project' | 'create-worktree' | 'delete-worktree'

const PROJECT_OPERATION_LABELS: Record<ProjectOperation, string> = {
  'add-project': 'Adding a project',
  'create-worktree': 'Creating a worktree',
  'delete-worktree': 'Deleting a worktree',
}

/**
 * Framework-independent project/worktree command coordinator for native chrome.
 * Durable project metadata and browser-tab membership remain owned by the
 * renderer-window project command service and Electron-backed workspace model.
 */
export class NativeBrowserShellProjectService {
  private pending: { operation: ProjectOperation, startedAt: number } | null = null

  constructor(
    private readonly getActions: () => NativeBrowserShellProjectActions,
    private readonly host: NativeBrowserShellProjectHost,
  ) {}

  async addProject(): Promise<ProjectWorkspaceCommandResult<{
    groupId: string | null
    tabId: number
  }>> {
    return this.runExclusive('add-project', async () => {
      const result = await this.host.chooseProject()
      if (!result.success) return { status: 'cancelled' }

      const normalizedPath = result.path.replace(/[\\/]+$/, '')
      // A project on another Mac says how it is named: its folder here is only a stand-in.
      const projectLabel = result.label || normalizedPath.split(/[\\/]/).pop() || result.path
      const actions = this.getActions()
      // The tab is created ungrouped and then moved into the new project
      // group. Hold sidebar snapshots across both steps so it first appears
      // inside the project instead of flashing under Tabs.
      const releaseSidebar = this.host.holdSidebar?.()
      try {
        // The folder is already chosen. An unspecified destination means an
        // interactive New Tab command and opens the tab selector/address bar.
        const tabId = await actions.addTab(NEWTAB_URL)
        if (tabId === null) {
          return { status: 'rejected', message: 'A project tab could not be created.' }
        }
        const attachment = await actions.attachProjectToBrowserTabAndGroup(
          tabId,
          result.path,
          projectLabel,
          { workspaceKind: 'project' },
        )
        if (attachment.status !== 'completed') return attachment
        return {
          status: 'completed',
          value: { groupId: attachment.value.groupId, tabId },
          ...(attachment.warning ? { warning: attachment.warning } : {}),
        }
      } finally {
        releaseSidebar?.()
      }
    })
  }

  async createWorktreeFromGroup(
    groupId: string,
  ): Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>> {
    return this.runExclusive('create-worktree', async () => {
      const actions = this.getActions()
      const group = actions.tabGroups.find((candidate) => candidate.id === groupId)
      if (!group) {
        return { status: 'rejected', message: 'The requested project group no longer exists.' }
      }
      return actions.createWorktreeFromProjectGroup(group)
    })
  }

  async createWorktreeInSection(
    section: NativeBrowserShellState['tabSections'][number],
  ): Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>> {
    return this.runExclusive('create-worktree', () => (
      this.getActions().createWorktreeFromProjectSection(section)
    ))
  }

  async deleteWorktreeFromGroup(
    groupId: string,
  ): Promise<ProjectWorkspaceCommandResult> {
    return this.runExclusive('delete-worktree', async () => {
      const actions = this.getActions()
      const group = actions.tabGroups.find((candidate) => candidate.id === groupId)
      if (!group) {
        return { status: 'rejected', message: 'The requested worktree group no longer exists.' }
      }
      return actions.deleteWorktreeFromProjectGroup(group)
    })
  }

  private async runExclusive<T>(
    name: ProjectOperation,
    operation: () => Promise<ProjectWorkspaceCommandResult<T>>,
  ): Promise<ProjectWorkspaceCommandResult<T>> {
    if (this.pending) {
      const { operation: running, startedAt } = this.pending
      console.warn('[native-shell:project] rejected while another operation is pending', {
        requested: name, pending: running, pendingForMs: Date.now() - startedAt,
      })
      return {
        status: 'rejected',
        message: `${PROJECT_OPERATION_LABELS[running]} is still in progress.`,
      }
    }
    const pending = { operation: name, startedAt: Date.now() }
    this.pending = pending
    try {
      return await operation()
    } catch (error) {
      return { status: 'rejected', message: projectCommandErrorMessage(error) }
    } finally {
      if (this.pending === pending) this.pending = null
    }
  }
}
