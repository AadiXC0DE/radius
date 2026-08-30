import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import {
  enqueueRendererDebugLog,
  serializeRendererDebugPayload,
} from './renderer-debug-log-queue'

const PROJECT_GROUP_ORDER_DEBUG_RUN_ID = 'project-group-order-r1'
const PROJECT_GROUP_ORDER_DEBUG_STORAGE_KEY = 'browser-shell:project-group-order-debug'
const PROJECT_GROUP_ORDER_TRACE_PREFIX = 'project-group-order-'

let projectGroupOrderDebugSeq = 0
let projectGroupOrderTraceSeq = 0

type NativeSnapshotLike = {
  activeTabId?: number | null
  cause?: { operationId?: string } | null
  groups?: ReadonlyArray<{
    groupId?: number
    id?: number
    index?: number
    metadata?: unknown
    title?: string
  }>
  ids?: readonly number[]
  revision?: number
  states?: ReadonlyArray<{ groupId?: number; id: number; pinned?: boolean }>
}

function storageDebugEnabled(storage: Storage | undefined): boolean {
  if (!storage) return false
  try {
    return storage.getItem(PROJECT_GROUP_ORDER_DEBUG_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function isProjectGroupOrderDebugEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (import.meta.env?.VITE_RADIUS_PROJECT_GROUP_ORDER_DEBUG === '1') return true
  if (typeof window === 'undefined') return false
  return storageDebugEnabled(window.localStorage) || storageDebugEnabled(window.sessionStorage)
}

export function isProjectGroupOrderTraceId(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PROJECT_GROUP_ORDER_TRACE_PREFIX)
}

export function projectGroupOrderTraceIdFromCause(
  cause: { operationId?: string } | null | undefined,
): string | null {
  return isProjectGroupOrderTraceId(cause?.operationId) ? cause.operationId : null
}

export function createProjectGroupOrderTraceId(label: string): string | null {
  if (!isProjectGroupOrderDebugEnabled()) return null
  const normalizedLabel = label.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
  projectGroupOrderTraceSeq += 1
  return `${PROJECT_GROUP_ORDER_TRACE_PREFIX}${normalizedLabel || 'operation'}-${Date.now().toString(36)}-${projectGroupOrderTraceSeq}`
}

export function summarizeProjectGroupOrder(
  groups: readonly TabGroup[],
  orderedTabIds: readonly number[] = [],
): Array<Record<string, unknown>> {
  const tabIndexById = new Map(orderedTabIds.map((tabId, index) => [tabId, index]))
  return groups.map((group, recordIndex) => ({
    recordIndex,
    id: group.id,
    nativeGroupId: group.nativeGroupId ?? null,
    kind: group.kind ?? null,
    workspaceKind: group.workspaceKind ?? null,
    pinned: group.pinned === true,
    tabIds: [...group.tabIds],
    firstNativeTabIndex: group.tabIds.reduce<number | null>((first, tabId) => {
      const index = tabIndexById.get(tabId)
      if (index === undefined) return first
      return first === null ? index : Math.min(first, index)
    }, null),
    nativeOrderIndex: group.nativeOrderIndex ?? null,
    emptyGroupOrderIndex: group.emptyGroupOrderIndex ?? null,
  }))
}

export function summarizeProjectGroupPlacement(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null
  const placement = value as Record<string, unknown>
  const refId = (candidate: unknown): number | null => {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate
    if (!candidate || typeof candidate !== 'object') return null
    const id = (candidate as Record<string, unknown>).id
    return typeof id === 'number' && Number.isFinite(id) ? id : null
  }
  return {
    index: typeof placement.index === 'number' ? placement.index : null,
    beforeTabId: refId(placement.before),
    afterTabId: refId(placement.after),
  }
}

export function summarizeProjectGroupNativeSnapshot(
  snapshot: NativeSnapshotLike | null | undefined,
): Record<string, unknown> | null {
  if (!snapshot) return null
  const ids = [...(snapshot.ids ?? [])]
  const memberIdsByNativeGroup = new Map<number, number[]>()
  for (const state of snapshot.states ?? []) {
    if (typeof state.groupId !== 'number' || state.groupId <= 0) continue
    const members = memberIdsByNativeGroup.get(state.groupId) ?? []
    members.push(state.id)
    memberIdsByNativeGroup.set(state.groupId, members)
  }
  return {
    activeTabId: snapshot.activeTabId ?? null,
    ids,
    revision: snapshot.revision ?? null,
    groups: (snapshot.groups ?? []).map((group, snapshotIndex) => {
      const nativeGroupId = Number(group.groupId ?? group.id)
      return {
        snapshotIndex,
        nativeGroupId: Number.isFinite(nativeGroupId) ? nativeGroupId : null,
        index: group.index ?? null,
        title: group.title ?? null,
        memberTabIds: Number.isFinite(nativeGroupId)
          ? memberIdsByNativeGroup.get(nativeGroupId) ?? []
          : [],
        metadata: group.metadata ?? null,
      }
    }),
  }
}

export function logProjectGroupOrderDebug(
  traceId: string | null | undefined,
  layer: string,
  event: string,
  data: Record<string, unknown> = {},
): void {
  if (!isProjectGroupOrderTraceId(traceId)) return
  const serialized = serializeRendererDebugPayload({
    ...data,
    event,
    layer,
    seq: ++projectGroupOrderDebugSeq,
    traceId,
    wallTime: new Date().toISOString(),
  })
  if (!serialized || typeof window === 'undefined') return

  enqueueRendererDebugLog(() => {
    console.info('[project-group-order]', serialized.value)
    void window.browserShell?.debugLog?.({
      runId: PROJECT_GROUP_ORDER_DEBUG_RUN_ID,
      hypothesisId: 'single-truth-order',
      location: `tabs.project-group-order.${layer}.${event}`,
      message: 'Project/worktree group order trace',
      data: serialized.value as Record<string, unknown>,
    }).catch(() => undefined)
  })
}
