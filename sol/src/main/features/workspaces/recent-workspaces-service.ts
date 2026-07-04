import {
  existsSync,
  readFileSync,
} from 'node:fs'
import path from 'node:path'

import { solBrowserStatePath } from '@main/lib/persistence/sol-browser-state'
import { listSolWorktrees, touchSolWorktreeWorkspace } from '@main/features/worktrees/worktree-service'
import { writeUtf8Atomic } from '@main/lib/encoding/safe-utf8'
import type { BrowserShellWorkspaceRecord } from '@shared/worktrees/contracts'
import {
  RECENT_WORKSPACES_CHANGED_EVENT,
  type BrowserShellRecentWorkspaceRecord,
  type BrowserShellRecentWorkspacesResponse,
  type BrowserShellRecordRecentWorkspaceRequest,
  type BrowserShellRemoveRecentWorkspaceRequest,
} from '@shared/workspaces/recent-workspaces'

const RECENT_WORKSPACES_STATE_FILE = 'recent-workspaces.json'
const RECENT_WORKSPACES_VERSION = 1
const MAX_RECENT_WORKSPACES = 8
let broadcastOverride: ((payload: BrowserShellRecentWorkspacesResponse) => void) | null = null

type RecentWorkspacesState = {
  version: typeof RECENT_WORKSPACES_VERSION
  recentWorkspaces: BrowserShellRecentWorkspaceRecord[]
}

function recentWorkspacesPath(): string {
  return solBrowserStatePath(RECENT_WORKSPACES_STATE_FILE)
}

function recentWorkspacesBackupPath(): string {
  return `${recentWorkspacesPath()}.bak`
}

function deriveNameFromPath(workspacePath: string): string {
  const normalized = workspacePath.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || workspacePath
}

function normalizeWorkspacePath(candidate: string | null | undefined): string | null {
  const trimmed = candidate?.trim()
  if (!trimmed) return null
  return path.isAbsolute(trimmed) ? path.resolve(trimmed) : null
}

function normalizeName(name: string | null | undefined, workspacePath: string): string {
  return name?.trim().replace(/\s+/g, ' ') || deriveNameFromPath(workspacePath)
}

function normalizeTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : Date.now()
}

function normalizeRecentWorkspaceRecord(candidate: unknown): BrowserShellRecentWorkspaceRecord | null {
  if (!candidate || typeof candidate !== 'object') return null
  const record = candidate as BrowserShellRecentWorkspaceRecord
  const workspacePath = normalizeWorkspacePath(record.path)
  if (!workspacePath) return null

  return {
    path: workspacePath,
    name: normalizeName(record.name, workspacePath),
    lastOpened: normalizeTimestamp(record.lastOpened),
    ...((record.kind === 'project' || record.kind === 'worktree') ? { kind: record.kind } : {}),
    ...(typeof record.workspaceId === 'string' && record.workspaceId.trim()
      ? { workspaceId: record.workspaceId.trim() }
      : {}),
    ...(typeof record.sourceProjectPath === 'string' && record.sourceProjectPath.trim()
      ? { sourceProjectPath: record.sourceProjectPath.trim() }
      : {}),
  }
}

function normalizeState(candidate: unknown): RecentWorkspacesState | null {
  if (Array.isArray(candidate)) {
    return {
      version: RECENT_WORKSPACES_VERSION,
      recentWorkspaces: candidate
        .map(normalizeRecentWorkspaceRecord)
        .filter((record): record is BrowserShellRecentWorkspaceRecord => Boolean(record)),
    }
  }

  if (!candidate || typeof candidate !== 'object') return null
  const state = candidate as Partial<RecentWorkspacesState>
  if (!Array.isArray(state.recentWorkspaces)) return null
  return {
    version: RECENT_WORKSPACES_VERSION,
    recentWorkspaces: state.recentWorkspaces
      .map(normalizeRecentWorkspaceRecord)
      .filter((record): record is BrowserShellRecentWorkspaceRecord => Boolean(record)),
  }
}

function readStateFile(filePath: string): RecentWorkspacesState | null {
  if (!existsSync(filePath)) return null
  try {
    return normalizeState(JSON.parse(readFileSync(filePath, 'utf8')))
  } catch {
    return null
  }
}

function readRecentWorkspacesState(): RecentWorkspacesState {
  return readStateFile(recentWorkspacesPath())
    ?? readStateFile(recentWorkspacesBackupPath())
    ?? { version: RECENT_WORKSPACES_VERSION, recentWorkspaces: [] }
}

function atomicWrite(filePath: string, contents: string): void {
  writeUtf8Atomic(filePath, contents)
}

function writeRecentWorkspacesState(state: RecentWorkspacesState): void {
  const contents = `${JSON.stringify(state, null, 2)}\n`
  atomicWrite(recentWorkspacesPath(), contents)
  atomicWrite(recentWorkspacesBackupPath(), contents)
}

function toRecentWorkspaceRecord(workspace: BrowserShellWorkspaceRecord): BrowserShellRecentWorkspaceRecord | null {
  const workspacePath = normalizeWorkspacePath(workspace.rootPath)
  if (!workspacePath) return null
  return {
    path: workspacePath,
    name: normalizeName(workspace.label, workspacePath),
    lastOpened: normalizeTimestamp(workspace.lastUsedAt || workspace.updatedAt || workspace.createdAt),
    kind: workspace.kind,
    workspaceId: workspace.id,
    ...(workspace.sourceProjectPath ? { sourceProjectPath: workspace.sourceProjectPath } : {}),
  }
}

function mergeRecentWorkspaces(
  persisted: readonly BrowserShellRecentWorkspaceRecord[],
  worktrees: readonly BrowserShellWorkspaceRecord[],
): BrowserShellRecentWorkspaceRecord[] {
  const byPath = new Map<string, BrowserShellRecentWorkspaceRecord>()
  const deletingWorktreePaths = new Set(
    worktrees
      .filter((workspace) => workspace.worktree?.status === 'deleting')
      .map((workspace) => normalizeWorkspacePath(workspace.rootPath))
      .filter((workspacePath): workspacePath is string => Boolean(workspacePath)),
  )

  for (const workspace of worktrees) {
    if (workspace.worktree?.status === 'deleting') continue
    const record = toRecentWorkspaceRecord(workspace)
    if (record) byPath.set(record.path, record)
  }

  for (const record of persisted) {
    if (deletingWorktreePaths.has(record.path)) continue
    const existing = byPath.get(record.path)
    byPath.set(record.path, {
      ...existing,
      ...record,
      // Worktree metadata owns the durable label; explicit recent opens only
      // contribute recency and legacy metadata for worktree-backed paths.
      name: existing?.kind === 'worktree' ? existing.name : record.name,
      kind: record.kind ?? existing?.kind,
      workspaceId: record.workspaceId ?? existing?.workspaceId,
      sourceProjectPath: record.sourceProjectPath ?? existing?.sourceProjectPath,
      lastOpened: Math.max(record.lastOpened, existing?.lastOpened ?? 0),
    })
  }

  return [...byPath.values()]
    .sort((first, second) => second.lastOpened - first.lastOpened)
    .slice(0, MAX_RECENT_WORKSPACES)
}

function readMergedRecentWorkspaces(): BrowserShellRecentWorkspaceRecord[] {
  return mergeRecentWorkspaces(
    readRecentWorkspacesState().recentWorkspaces,
    listSolWorktrees().worktrees,
  )
}

function response(): BrowserShellRecentWorkspacesResponse {
  return {
    success: true,
    recentWorkspaces: readMergedRecentWorkspaces(),
  }
}

export function _setRecentWorkspacesBroadcasterForTests(
  broadcaster: ((payload: BrowserShellRecentWorkspacesResponse) => void) | null,
): void {
  broadcastOverride = broadcaster
}

export function broadcastRecentWorkspacesChanged(): void {
  const payload = response()
  if (broadcastOverride) {
    broadcastOverride(payload)
    return
  }

  void import('electron').then(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(RECENT_WORKSPACES_CHANGED_EVENT, payload)
      }
    }
  }).catch(() => {
    // Tests and non-Electron utilities can exercise the state service without
    // a live BrowserWindow implementation.
  })
}

export function listRecentWorkspaces(): BrowserShellRecentWorkspacesResponse {
  return response()
}

export function recordRecentWorkspaceOpen(
  request: BrowserShellRecordRecentWorkspaceRequest,
  options: { broadcast?: boolean } = {},
): BrowserShellRecentWorkspacesResponse {
  const workspacePath = normalizeWorkspacePath(request.path)
  if (!workspacePath) return response()

  const record: BrowserShellRecentWorkspaceRecord = {
    path: workspacePath,
    name: normalizeName(request.name, workspacePath),
    lastOpened: normalizeTimestamp(request.lastOpened),
    ...((request.kind === 'project' || request.kind === 'worktree') ? { kind: request.kind } : {}),
    ...(request.workspaceId ? { workspaceId: request.workspaceId } : {}),
    ...(request.sourceProjectPath ? { sourceProjectPath: request.sourceProjectPath } : {}),
  }
  touchSolWorktreeWorkspace({
    rootPath: record.path,
    workspaceId: record.workspaceId,
  })

  const previous = readRecentWorkspacesState()
  writeRecentWorkspacesState({
    version: RECENT_WORKSPACES_VERSION,
    recentWorkspaces: [
      record,
      ...previous.recentWorkspaces.filter((entry) => entry.path !== record.path),
    ].slice(0, MAX_RECENT_WORKSPACES),
  })
  const next = response()
  if (options.broadcast !== false) broadcastRecentWorkspacesChanged()
  return next
}

export function removeRecentWorkspace(
  request: BrowserShellRemoveRecentWorkspaceRequest,
): BrowserShellRecentWorkspacesResponse {
  const workspacePath = normalizeWorkspacePath(request.path)
  if (!workspacePath) return response()
  const previous = readRecentWorkspacesState()
  writeRecentWorkspacesState({
    version: RECENT_WORKSPACES_VERSION,
    recentWorkspaces: previous.recentWorkspaces.filter((entry) => entry.path !== workspacePath),
  })
  const next = response()
  broadcastRecentWorkspacesChanged()
  return next
}

export function clearRecentWorkspaces(): BrowserShellRecentWorkspacesResponse {
  writeRecentWorkspacesState({
    version: RECENT_WORKSPACES_VERSION,
    recentWorkspaces: [],
  })
  const next = response()
  broadcastRecentWorkspacesChanged()
  return next
}
