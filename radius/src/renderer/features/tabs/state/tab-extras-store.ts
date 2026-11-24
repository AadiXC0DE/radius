import type { BrowserShellRuntimeSelection } from '@shared/chat/contracts'
import { normalizeRuntimeSelection } from '@shared/internal-pages/newtab-presentation-seed'
import { createExternalStore } from '../../../shared/state/create-external-store.ts'
import { normalizeChatPageContextSeed, type ChatPageContextSeed } from '@shared/chat/chat-page-context'
import type {
  BrowserShellWorkspaceKind,
  BrowserShellWorktreeStatus,
} from '@shared/worktrees/contracts'

export type BrowserShellTabExtras = {
  /** Initial page attachment for one chat route; dismissal lives in the page. */
  chatPageContext?: ChatPageContextSeed
  /** Draft selection and initial runtime for a fresh conversation in this tab. */
  startChatRuntime?: BrowserShellRuntimeSelection
  /**
   * The draft selection was pinned for the user (a remembered pick at birth,
   * or what the draft showed when a pick elsewhere changed the memory), not
   * chosen in this tab. Such a draft still leaves a signed-out provider.
   */
  startChatRuntimePinned?: boolean
  activeConversationId?: string
  profileId?: string
  projectPath?: string
  projectLabel?: string
  workspaceKind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
  worktreeStatus?: BrowserShellWorktreeStatus
  worktreeError?: string
  /** Live retry preflight only; never restored from disk/native metadata. */
  worktreeRetrying?: boolean
  browsingSessionId?: string
  persistenceRootPath?: string
  git?: {
    worktreePath?: string
    branch?: string
  }
}

export type BrowserShellTabExtrasState = Record<number, BrowserShellTabExtras>

export type BrowserShellTabExtrasSyncSnapshot = {
  metadataExtras?: BrowserShellTabExtras
  storedExtras?: BrowserShellTabExtras
}

export type BrowserShellTabExtrasSyncResolution = {
  effectiveExtras?: BrowserShellTabExtras
  replaceStoredExtras: boolean
}

const STORAGE_KEY = 'browser-shell.tab-extras.v1'

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function workspaceKindValue(value: unknown): BrowserShellWorkspaceKind | undefined {
  return value === 'project' || value === 'worktree' ? value : undefined
}

function worktreeStatusValue(value: unknown): BrowserShellWorktreeStatus | undefined {
  return value === 'ready' || value === 'creating' || value === 'failed' || value === 'deleting'
    ? value
    : undefined
}

function persistedExtras(extras: BrowserShellTabExtras | undefined): BrowserShellTabExtras {
  if (!extras) return {}
  const { activeConversationId: _sessionOnlyActiveConversationId, worktreeRetrying: _liveRetry, ...persisted } = extras
  return JSON.parse(JSON.stringify(persisted)) as BrowserShellTabExtras
}

export function browserShellTabExtrasFromMetadata(metadata: unknown): BrowserShellTabExtras | undefined {
  const tabExtras = recordValue(recordValue(metadata)?.['radius'])?.['tabExtras']
  const value = recordValue(tabExtras)
  if (!value) return undefined
  const git = recordValue(value['git'])
  const profileId = stringValue(value['profileId'])
  const projectPath = stringValue(value['projectPath'])
  const projectLabel = stringValue(value['projectLabel'])
  const workspaceKind = workspaceKindValue(value['workspaceKind'])
  const workspaceId = stringValue(value['workspaceId'])
  const sourceProjectPath = stringValue(value['sourceProjectPath'])
  const worktreeStatus = worktreeStatusValue(value['worktreeStatus'])
  const worktreeError = stringValue(value['worktreeError'])
  const browsingSessionId = stringValue(value['browsingSessionId'])
  const persistenceRootPath = stringValue(value['persistenceRootPath'])
  const worktreePath = stringValue(git?.['worktreePath'])
  const branch = stringValue(git?.['branch'])
  const chatPageContext = normalizeChatPageContextSeed(value['chatPageContext'])
  const startChatRuntime = normalizeRuntimeSelection(value['startChatRuntime'])
  const runtimeRevision = recordValue(value['startChatRuntime'])?.['revision']
  if (startChatRuntime && typeof runtimeRevision === 'number' && Number.isSafeInteger(runtimeRevision) && runtimeRevision >= 0) {
    startChatRuntime.revision = runtimeRevision
  }
  const extras: BrowserShellTabExtras = {
    ...(startChatRuntime ? { startChatRuntime } : {}),
    ...(startChatRuntime && value['startChatRuntimePinned'] === true ? { startChatRuntimePinned: true } : {}),
    ...(chatPageContext ? { chatPageContext } : {}),
    ...(profileId ? { profileId } : {}),
    ...(projectPath ? { projectPath } : {}),
    ...(projectLabel ? { projectLabel } : {}),
    ...(workspaceKind ? { workspaceKind } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(sourceProjectPath ? { sourceProjectPath } : {}),
    ...(worktreeStatus ? { worktreeStatus } : {}),
    ...(worktreeError ? { worktreeError } : {}),
    ...(browsingSessionId ? { browsingSessionId } : {}),
    ...(persistenceRootPath ? { persistenceRootPath } : {}),
    ...(worktreePath || branch
      ? {
          git: {
            ...(worktreePath ? { worktreePath } : {}),
            ...(branch ? { branch } : {}),
          },
        }
      : {}),
  }
  return Object.keys(extras).length > 0 ? extras : undefined
}

export function browserShellMetadataWithTabExtras(
  metadata: unknown,
  extras: BrowserShellTabExtras | undefined,
  pinned: boolean,
  persistentGroupId?: string,
  groupMembershipPending = false,
): Record<string, unknown> {
  const root = { ...(recordValue(metadata) ?? {}) }
  const radius = { ...(recordValue(root['radius']) ?? {}) }
  const nextExtras = persistedExtras(extras)
  if (Object.keys(nextExtras).length > 0) radius['tabExtras'] = nextExtras
  else delete radius['tabExtras']
  if (Object.keys(radius).length > 0) root['radius'] = radius
  else delete root['radius']

  const existingMarker = recordValue(root['electronPersistentTab'])
  if (nextExtras.projectPath) {
    root['electronPersistentTab'] = {
      ...(existingMarker ?? {}),
      kind: 'project',
    }
  } else if (persistentGroupId) {
    root['electronPersistentTab'] = {
      ...(existingMarker ?? {}),
      kind: 'group',
      groupId: stringValue(existingMarker?.['groupId']) ?? persistentGroupId,
    }
  } else if (
    !groupMembershipPending &&
    (existingMarker?.['kind'] === 'project' || existingMarker?.['kind'] === 'group')
  ) {
    // A natively grouped tab whose group has not been projected yet keeps its
    // marker: demoting it makes the fork erase the persistent entry and mint a
    // fresh id once the group resolves.
    const { groupId: _persistentGroupId, ...markerWithoutGroup } = existingMarker
    root['electronPersistentTab'] = {
      ...markerWithoutGroup,
      kind: pinned ? 'pinned' : 'none',
    }
  }
  return root
}

export function browserShellTabExtrasEqual(
  left: BrowserShellTabExtras | undefined,
  right: BrowserShellTabExtras | undefined,
): boolean {
  return JSON.stringify(persistedExtras(left)) === JSON.stringify(persistedExtras(right))
}

export function browserShellMetadataHasPersistentTabIdentity(metadata: unknown): boolean {
  const marker = recordValue(recordValue(metadata)?.['electronPersistentTab'])
  const id = stringValue(marker?.['id'])
  const kind = marker?.['kind']
  return Boolean(id && (kind === 'pinned' || kind === 'project' || kind === 'group'))
}

export function resolveBrowserShellTabExtrasSync(
  previous: BrowserShellTabExtrasSyncSnapshot | undefined,
  current: BrowserShellTabExtrasSyncSnapshot,
  metadataHasPersistentTabIdentity: boolean,
  metadataIsWriteEcho = false,
): BrowserShellTabExtrasSyncResolution {
  const metadataChanged = previous
    ? !browserShellTabExtrasEqual(previous.metadataExtras, current.metadataExtras)
    : false
  const storedExtrasChanged = previous
    ? !browserShellTabExtrasEqual(previous.storedExtras, current.storedExtras)
    : false

  // Fresh native tabs can publish their workspace before a persistent id is
  // minted. The chat host's profile bootstrap is not a competing workspace
  // edit; importing this seed must happen before the first write-back.
  const adoptWorkspaceSeed = Boolean(current.metadataExtras?.projectPath || current.metadataExtras?.startChatRuntime)
    && tabExtrasHaveOnlyProfile(current.storedExtras)
    && (!current.metadataExtras?.profileId || !current.storedExtras?.profileId
      || current.metadataExtras.profileId === current.storedExtras.profileId)

  const preferMetadata = previous
    ? metadataChanged && !storedExtrasChanged && !metadataIsWriteEcho
    : metadataHasPersistentTabIdentity || current.storedExtras === undefined || adoptWorkspaceSeed
  const effectiveExtras = preferMetadata
    ? current.metadataExtras
    : current.storedExtras ?? current.metadataExtras

  return {
    effectiveExtras,
    replaceStoredExtras:
      preferMetadata &&
      !browserShellTabExtrasEqual(current.metadataExtras, current.storedExtras),
  }
}

export function tabExtrasHaveOnlyProfile(extras: BrowserShellTabExtras | undefined): boolean {
  return Object.entries(extras ?? {}).every(([key, value]) => key === 'profileId' || value === undefined)
}

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function readPersistedState(): BrowserShellTabExtrasState {
  if (!canUseStorage()) return {}

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, BrowserShellTabExtras>
    return Object.fromEntries(
      Object.entries(parsed)
        .map(([key, value]) => {
          const { activeConversationId: _sessionOnlyActiveConversationId, worktreeRetrying: _liveRetry, ...rest } = value
          return [Number(key), rest]
        })
        .filter(([key, value]) => Number.isFinite(key) && typeof value === 'object' && value !== null),
    )
  } catch {
    return {}
  }
}

function persistState(state: BrowserShellTabExtrasState): void {
  if (!canUseStorage()) return

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state, (key, value) =>
      key === 'worktreeRetrying' ? undefined : value,
    ))
  } catch {
    // Persistence is best-effort.
  }
}

const base = createExternalStore<BrowserShellTabExtrasState>({
  initial: readPersistedState,
  persist: persistState,
})

function shallowExtrasEqual(
  left: BrowserShellTabExtras | undefined,
  right: BrowserShellTabExtras | undefined,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) {
    const typedKey = key as keyof BrowserShellTabExtras
    if (!Object.is(left[typedKey], right[typedKey])) return false
  }
  return true
}

export const browserShellTabExtrasStore = {
  getSnapshot: base.getSnapshot,
  subscribe: base.subscribe,

  getExtras(tabId: number): BrowserShellTabExtras | undefined {
    return base.getSnapshot()[tabId]
  },

  updateExtras(tabId: number, patch: Partial<BrowserShellTabExtras>): BrowserShellTabExtras {
    let next: BrowserShellTabExtras = {}
    base.setState((prev) => {
      next = { ...prev[tabId], ...patch }
      if (shallowExtrasEqual(prev[tabId], next)) return prev
      return { ...prev, [tabId]: next }
    })
    return next
  },

  updateMany(
    updates: readonly { tabId: number; patch: Partial<BrowserShellTabExtras> }[],
  ): BrowserShellTabExtrasState {
    let committed = base.getSnapshot()
    base.setState((prev) => {
      let next = prev
      for (const update of updates) {
        const extras = { ...next[update.tabId], ...update.patch }
        if (shallowExtrasEqual(next[update.tabId], extras)) continue
        if (next === prev) next = { ...prev }
        next[update.tabId] = extras
      }
      committed = next
      return next
    })
    return committed
  },

  replacePersistedExtras(tabId: number, extras: BrowserShellTabExtras): BrowserShellTabExtras {
    let next: BrowserShellTabExtras = {}
    base.setState((prev) => {
      const activeConversationId = prev[tabId]?.activeConversationId
      const worktreeRetrying = prev[tabId]?.workspaceId === extras.workspaceId && prev[tabId]?.worktreeRetrying
      next = {
        ...persistedExtras(extras),
        ...(activeConversationId ? { activeConversationId } : {}),
        ...(worktreeRetrying ? { worktreeRetrying } : {}),
      }
      if (shallowExtrasEqual(prev[tabId], next)) return prev
      return { ...prev, [tabId]: next }
    })
    return next
  },

  removeExtras(tabId: number): void {
    base.setState((prev) => {
      if (!(tabId in prev)) return prev
      const { [tabId]: _removed, ...rest } = prev
      return rest
    })
  },

  transferExtras(
    sourceTabId: number,
    targetTabId: number,
    patch: Partial<BrowserShellTabExtras> = {},
  ): BrowserShellTabExtras {
    let next: BrowserShellTabExtras = {}
    base.setState((prev) => {
      const { [sourceTabId]: sourceExtras, ...rest } = prev
      next = { ...sourceExtras, ...patch }
      return { ...rest, [targetTabId]: next }
    })
    return next
  },

  clear(): void {
    base.setState((prev) => (Object.keys(prev).length === 0 ? prev : {}))
  },
}
