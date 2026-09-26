import type { RendererAgentAuthStatusSnapshot } from '@renderer/features/chat/host/renderer-agent-auth-status-store'
import type { ChatInternalPageBridgeAuxiliarySurface } from '@renderer/features/tabs/runtime/renderer-chat-internal-page-bridge-service'
import type {
  NativeBrowserShellTabsSource,
  NativeBrowserShellTabsSourceSnapshot,
} from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import type { SettingsPreferencesSnapshot } from '@renderer/features/settings/state/settings-preferences-store'
import type { SkillsStoreSnapshot } from '@renderer/features/skills/state/skills-store'
import type { NewtabHostWebContents } from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import type { NewtabReadyRequest } from '@renderer/features/tabs/internal-pages/newtab-events'
import type {
  ArchivedProject,
  RecentProject,
} from '@renderer/features/tabs/state/recent-projects-store'
import type {
  BrowserShellTabExtras,
  BrowserShellTabExtrasState,
} from '@renderer/features/tabs/state/tab-extras-store'
import type {
  NewtabGlobalSnapshot,
  NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/chat'

type NewtabSnapshotSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

interface RendererNewtabSnapshotStateSource<T> {
  getSnapshot: () => T
  subscribe: (listener: () => void) => () => void
}

interface RendererNewtabSnapshotTimers {
  clearTimeout: (handle: unknown) => void
  setTimeout: (callback: () => void, delayMs: number) => unknown
}

interface NewtabSnapshotTarget {
  browserTabId: number
  webContents: NewtabHostWebContents
}

interface NewtabSnapshotRecord extends NewtabSnapshotTarget {
  globalRevision: number
  globalRetryHandles: unknown[]
  tabRetryHandles: unknown[]
  tabSignature: string
  tabSnapshot: NewtabTabSnapshot
}

interface GlobalSnapshotCache {
  agentAuthStatuses: RendererAgentAuthStatusSnapshot['statuses']
  archivedProjects: readonly ArchivedProject[]
  declaredChatDefaults: SettingsPreferencesSnapshot['declaredChatDefaults']
  agentHarnessModelCatalogs: SettingsPreferencesSnapshot['agentHarnessModelCatalogs']
  agentHarnessRuntimeCatalogs: SettingsPreferencesSnapshot['agentHarnessRuntimeCatalogs']
  piRuntimeModelOverrides: SettingsPreferencesSnapshot['piRuntimeModelOverrides']
  recentProjects: readonly RecentProject[]
  revision: number
  skills: SkillsStoreSnapshot['skills']
  snapshot: NewtabGlobalSnapshot
}

export interface RendererNewtabSnapshotDependencies {
  agentAuth: RendererNewtabSnapshotStateSource<RendererAgentAuthStatusSnapshot>
  archivedProjects: RendererNewtabSnapshotStateSource<readonly ArchivedProject[]>
  auxiliarySurface: RendererNewtabSnapshotStateSource<ChatInternalPageBridgeAuxiliarySurface | null>
  available: () => boolean
  encodeGroupId: (groupId: string) => string
  postGlobal: (webContents: NewtabHostWebContents, snapshot: NewtabGlobalSnapshot) => void
  postTab: (webContents: NewtabHostWebContents, snapshot: NewtabTabSnapshot) => void
  recentProjects: RendererNewtabSnapshotStateSource<readonly RecentProject[]>
  resolveInitialRuntimeSelection: (
    declaredChatDefaults: SettingsPreferencesSnapshot['declaredChatDefaults'],
    options: {
      agentExecutionMode: 'project'
      agentAuthStatuses: RendererAgentAuthStatusSnapshot['statuses']
    },
  ) => NewtabGlobalSnapshot['defaultRuntimeSelection']
  settings: RendererNewtabSnapshotStateSource<SettingsPreferencesSnapshot>
  skills: RendererNewtabSnapshotStateSource<SkillsStoreSnapshot>
  subscribeReady: (listener: (request: NewtabReadyRequest) => void) => () => void
  tabExtras: RendererNewtabSnapshotStateSource<BrowserShellTabExtrasState>
  timers: RendererNewtabSnapshotTimers
}

const PUSH_RETRY_DELAYS_MS = [100, 500, 1_500] as const

function projectRecentProject(entry: RecentProject) {
  return {
    path: entry.path,
    name: entry.name,
    lastOpened: entry.lastOpened,
    ...(entry.kind ? { kind: entry.kind } : {}),
    ...(entry.branch !== undefined ? { branch: entry.branch } : {}),
    ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
    ...(entry.sourceProjectPath ? { sourceProjectPath: entry.sourceProjectPath } : {}),
    ...(entry.setupStatus ? { setupStatus: entry.setupStatus } : {}),
    ...(entry.worktreeOrigin ? { worktreeOrigin: entry.worktreeOrigin } : {}),
  }
}

function projectArchivedProject(entry: ArchivedProject) {
  return {
    ...projectRecentProject(entry),
    archivedAt: entry.archivedAt,
  }
}

export function buildNewtabGlobalSnapshot(
  dependencies: Pick<
    RendererNewtabSnapshotDependencies,
    'resolveInitialRuntimeSelection'
  >,
  input: {
    agentAuthStatuses: RendererAgentAuthStatusSnapshot['statuses']
    archivedProjects: readonly ArchivedProject[]
    recentProjects: readonly RecentProject[]
    settings: SettingsPreferencesSnapshot
    skills: SkillsStoreSnapshot['skills']
  },
): NewtabGlobalSnapshot {
  const { settings } = input
  return {
    skills: [...input.skills],
    recentProjects: input.recentProjects.map(projectRecentProject),
    archivedProjects: input.archivedProjects.map(projectArchivedProject),
    defaultRuntimeSelection: dependencies.resolveInitialRuntimeSelection(
      settings.declaredChatDefaults,
      {
        agentExecutionMode: 'project',
        agentAuthStatuses: input.agentAuthStatuses,
      },
    ),
    ...(settings.declaredChatDefaults?.permissions
      ? { permissions: settings.declaredChatDefaults.permissions }
      : {}),
    piRuntimeModelOverrides: settings.piRuntimeModelOverrides,
    agentHarnessRuntimeCatalogs: settings.agentHarnessRuntimeCatalogs,
    agentHarnessModelCatalogs: settings.agentHarnessModelCatalogs,
    ...(input.agentAuthStatuses
      ? { agentAuthStatuses: input.agentAuthStatuses }
      : {}),
  }
}

export function buildNewtabTabSnapshot(
  browserTabId: number,
  extras: BrowserShellTabExtras | null,
  workspaceGroupId: string | null,
  encodeGroupId: (groupId: string) => string,
): NewtabTabSnapshot {
  return {
    browserTabId,
    automationGroupId: workspaceGroupId ? encodeGroupId(workspaceGroupId) : null,
    projectAttachment: {
      projectPath: extras?.projectPath ?? null,
      projectLabel: extras?.projectLabel ?? null,
      workspaceKind: extras?.workspaceKind ?? null,
      workspaceId: extras?.workspaceId ?? null,
      sourceProjectPath: extras?.sourceProjectPath ?? null,
    },
  }
}

function tabSnapshotSignature(snapshot: NewtabTabSnapshot): string {
  const attachment = snapshot.projectAttachment
  return JSON.stringify([
    snapshot.browserTabId,
    snapshot.automationGroupId ?? null,
    attachment.projectPath,
    attachment.projectLabel,
    attachment.workspaceKind ?? null,
    attachment.workspaceId ?? null,
    attachment.sourceProjectPath ?? null,
  ])
}

/**
 * Window-lifetime owner of host-to-newtab snapshot projection and delivery.
 *
 * The service owns no committed browser state. It re-reads the Electron-backed
 * tab source for both the active tab and detached sidechat owner, then projects
 * shared renderer stores into the two typed page snapshots. React is not part
 * of target selection, retry timing, ready replay, or cleanup.
 */
export class RendererNewtabSnapshotService {
  private owner: object | null = null
  private source: NewtabSnapshotSource | null = null
  private releases: Array<() => void> = []
  private records = new Map<'active' | 'sidechat', NewtabSnapshotRecord>()
  private globalCache: GlobalSnapshotCache | null = null

  constructor(private readonly dependencies: RendererNewtabSnapshotDependencies) {}

  bind(owner: object, source: NewtabSnapshotSource): void {
    if (!this.dependencies.available()) {
      if (this.owner) this.stop()
      return
    }
    if (this.owner !== owner || this.source !== source) {
      this.stop()
      this.owner = owner
      this.source = source
      this.releases = [
        source.subscribe(this.reconcile),
        this.dependencies.agentAuth.subscribe(this.reconcile),
        this.dependencies.archivedProjects.subscribe(this.reconcile),
        this.dependencies.auxiliarySurface.subscribe(this.reconcile),
        this.dependencies.recentProjects.subscribe(this.reconcile),
        this.dependencies.settings.subscribe(this.reconcile),
        this.dependencies.skills.subscribe(this.reconcile),
        this.dependencies.tabExtras.subscribe(this.reconcile),
        this.dependencies.subscribeReady(this.handleReady),
      ]
    }
    this.reconcile()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly reconcile = (): void => {
    const source = this.source
    if (!this.owner || !source) return
    const sourceSnapshot = source.getSnapshot()
    const global = this.currentGlobalSnapshot()
    const activeTabId = sourceSnapshot.activeTabId
      ?? sourceSnapshot.tabs.find((tab) => tab.active)?.tabId
      ?? null
    this.reconcileTarget(
      'active',
      activeTabId === null
        ? null
        : this.targetForTab(sourceSnapshot, activeTabId),
      sourceSnapshot,
      global,
    )

    const auxiliary = this.dependencies.auxiliarySurface.getSnapshot()
    const sidechatTarget = auxiliary && !auxiliary.webContents.isDestroyed
      ? {
          browserTabId: auxiliary.binding.browserTabId,
          webContents: auxiliary.webContents as NewtabHostWebContents,
        }
      : null
    this.reconcileTarget('sidechat', sidechatTarget, sourceSnapshot, global)
  }

  private targetForTab(
    sourceSnapshot: NativeBrowserShellTabsSourceSnapshot,
    browserTabId: number,
  ): NewtabSnapshotTarget | null {
    const webContents = sourceSnapshot.getWebContentsById(browserTabId) as NewtabHostWebContents | null
    if (!webContents || webContents.isDestroyed) return null
    return { browserTabId, webContents }
  }

  private currentGlobalSnapshot(): Pick<GlobalSnapshotCache, 'revision' | 'snapshot'> {
    const skills = this.dependencies.skills.getSnapshot().skills
    const recentProjects = this.dependencies.recentProjects.getSnapshot()
    const archivedProjects = this.dependencies.archivedProjects.getSnapshot()
    const settings = this.dependencies.settings.getSnapshot()
    const agentAuthStatuses = this.dependencies.agentAuth.getSnapshot().statuses
    const previous = this.globalCache
    if (
      previous
      && previous.skills === skills
      && previous.recentProjects === recentProjects
      && previous.archivedProjects === archivedProjects
      && previous.declaredChatDefaults === settings.declaredChatDefaults
      && previous.piRuntimeModelOverrides === settings.piRuntimeModelOverrides
      && previous.agentHarnessRuntimeCatalogs === settings.agentHarnessRuntimeCatalogs
      && previous.agentHarnessModelCatalogs === settings.agentHarnessModelCatalogs
      && previous.agentAuthStatuses === agentAuthStatuses
    ) {
      return previous
    }
    const next: GlobalSnapshotCache = {
      agentAuthStatuses,
      archivedProjects,
      declaredChatDefaults: settings.declaredChatDefaults,
      agentHarnessModelCatalogs: settings.agentHarnessModelCatalogs,
      agentHarnessRuntimeCatalogs: settings.agentHarnessRuntimeCatalogs,
      piRuntimeModelOverrides: settings.piRuntimeModelOverrides,
      recentProjects,
      revision: (previous?.revision ?? 0) + 1,
      skills,
      snapshot: buildNewtabGlobalSnapshot(this.dependencies, {
        agentAuthStatuses,
        archivedProjects,
        recentProjects,
        settings,
        skills,
      }),
    }
    this.globalCache = next
    return next
  }

  private reconcileTarget(
    slot: 'active' | 'sidechat',
    target: NewtabSnapshotTarget | null,
    sourceSnapshot: NativeBrowserShellTabsSourceSnapshot,
    global: Pick<GlobalSnapshotCache, 'revision' | 'snapshot'>,
  ): void {
    if (!target) {
      this.releaseRecord(slot)
      return
    }
    const extras = this.dependencies.tabExtras.getSnapshot()[target.browserTabId] ?? null
    const workspaceGroupId = sourceSnapshot.tabGroups.find((group) => (
      group.tabIds.includes(target.browserTabId)
    ))?.id ?? null
    const tabSnapshot = buildNewtabTabSnapshot(
      target.browserTabId,
      extras,
      workspaceGroupId,
      this.dependencies.encodeGroupId,
    )
    const tabSignature = tabSnapshotSignature(tabSnapshot)
    const previous = this.records.get(slot)
    if (!previous || previous.webContents !== target.webContents) {
      this.releaseRecord(slot)
      const record: NewtabSnapshotRecord = {
        ...target,
        globalRevision: global.revision,
        globalRetryHandles: [],
        tabRetryHandles: [],
        tabSignature,
        tabSnapshot,
      }
      this.records.set(slot, record)
      this.pushGlobal(record, global.snapshot, true)
      this.pushTab(record, tabSnapshot, true)
      return
    }

    previous.browserTabId = target.browserTabId
    if (previous.globalRevision !== global.revision) {
      previous.globalRevision = global.revision
      this.pushGlobal(previous, global.snapshot, false)
    }
    if (previous.tabSignature !== tabSignature) {
      previous.tabSignature = tabSignature
      previous.tabSnapshot = tabSnapshot
      this.pushTab(previous, tabSnapshot, false)
    }
  }

  private readonly handleReady = ({ browserTabId }: NewtabReadyRequest): void => {
    const global = this.currentGlobalSnapshot().snapshot
    for (const record of this.records.values()) {
      if (record.webContents.id !== browserTabId || record.webContents.isDestroyed) continue
      this.pushGlobal(record, global, true)
      this.pushTab(record, record.tabSnapshot, true)
    }
  }

  private pushGlobal(
    record: NewtabSnapshotRecord,
    snapshot: NewtabGlobalSnapshot,
    retry: boolean,
  ): void {
    this.clearRetries(record.globalRetryHandles)
    this.dependencies.postGlobal(record.webContents, snapshot)
    if (retry) {
      record.globalRetryHandles = this.scheduleRetries(record, () => {
        this.dependencies.postGlobal(record.webContents, snapshot)
      })
    }
  }

  private pushTab(
    record: NewtabSnapshotRecord,
    snapshot: NewtabTabSnapshot,
    retry: boolean,
  ): void {
    this.clearRetries(record.tabRetryHandles)
    this.dependencies.postTab(record.webContents, snapshot)
    if (retry) {
      record.tabRetryHandles = this.scheduleRetries(record, () => {
        this.dependencies.postTab(record.webContents, snapshot)
      })
    }
  }

  private scheduleRetries(record: NewtabSnapshotRecord, push: () => void): unknown[] {
    return PUSH_RETRY_DELAYS_MS.map((delayMs) => (
      this.dependencies.timers.setTimeout(() => {
        if (
          !this.owner
          || record.webContents.isDestroyed
          || ![...this.records.values()].includes(record)
        ) return
        push()
      }, delayMs)
    ))
  }

  private clearRetries(handles: unknown[]): void {
    for (const handle of handles.splice(0)) this.dependencies.timers.clearTimeout(handle)
  }

  private releaseRecord(slot: 'active' | 'sidechat'): void {
    const record = this.records.get(slot)
    if (!record) return
    this.records.delete(slot)
    this.clearRetries(record.globalRetryHandles)
    this.clearRetries(record.tabRetryHandles)
  }

  private stop(): void {
    for (const release of this.releases.splice(0)) release()
    this.releaseRecord('active')
    this.releaseRecord('sidechat')
    this.owner = null
    this.source = null
    this.globalCache = null
  }
}
