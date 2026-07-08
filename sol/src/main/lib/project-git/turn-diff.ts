import { createHash } from 'node:crypto'

// Namespace import + unwrap (mirrors pi-event-normalizer): chat-core value
// imports only link reliably via subpath + CJS default-interop unwrapping
// under the node:test tsx loader.
import * as canonicalSolEventsModule from '@inspector/chat-core/agent/canonical-sol-events'
import { chatTurnService } from '@main/lib/chat/chat-turn-service'
import type { ChatTurnFileChangeRecord } from '@main/lib/chat/chat-turn-journal'
import type {
  ProjectGitBranchDiffEnumerateFile,
  ProjectGitBranchDiffFilesItemRequest,
  ProjectGitTurnDiffEnumerateResponse,
  ProjectGitTurnDiffFilesResponse,
} from '@shared/project-git/contracts'

type CanonicalSolEventsModule = typeof import('@inspector/chat-core/agent/canonical-sol-events')

function unwrapModuleNamespace<T extends object>(module: T): T {
  const defaultExport = Reflect.get(module, 'default')
  return defaultExport && typeof defaultExport === 'object' ? defaultExport as T : module
}

const { createPatchFromDisplayDiff } =
  unwrapModuleNamespace(canonicalSolEventsModule) as CanonicalSolEventsModule

type AggregatedTurnFileChange = {
  path: string
  status: ProjectGitBranchDiffEnumerateFile['status']
  additions: number
  deletions: number
  isBinary: boolean
  patch: string | null
  displayDiff: string | null
  firstChangedLine: number | null
  revision: string
  changedBytes: number | null
  seq: number
}

function normalizeProjectPath(projectPath: string): string {
  return projectPath.trim()
}

function normalizeTurnId(turnId: string): string {
  return turnId.trim()
}

function normalizeProjectRelativePath(rawPath: string): string | null {
  const withoutLeadingSlash = rawPath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!withoutLeadingSlash) return null
  const parts = withoutLeadingSlash.split('/').filter(Boolean)
  if (parts.some((part) => part === '..')) return null
  return parts.join('/')
}

function hashRevision(parts: string[]): string {
  const hash = createHash('sha256')
  for (const part of parts) {
    hash.update(part)
    hash.update('\0')
  }
  return hash.digest('hex')
}

function statusFromRecord(record: ChatTurnFileChangeRecord): ProjectGitBranchDiffEnumerateFile['status'] {
  return record.status
}

function logTurnDiffDebug(event: string, details: Record<string, unknown> = {}): void {
  console.info('[project-git:turn-diff-debug]', event, details)
}

function normalizedFileChangeDedupeKey(record: ChatTurnFileChangeRecord, path: string): string {
  return hashRevision([
    record.toolId ?? '',
    path,
    record.status,
    String(record.additions),
    String(record.deletions),
    record.patch ?? '',
    record.displayDiff ?? '',
    String(record.firstChangedLine ?? ''),
    record.isBinary ? '1' : '0',
  ])
}

function normalizeAndDedupeTurnFileChanges(records: ChatTurnFileChangeRecord[]): ChatTurnFileChangeRecord[] {
  const seen = new Set<string>()
  const normalizedRecords: ChatTurnFileChangeRecord[] = []
  for (const record of records) {
    const path = normalizeProjectRelativePath(record.path)
    if (!path) continue
    const dedupeKey = normalizedFileChangeDedupeKey(record, path)
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    normalizedRecords.push({ ...record, path })
  }
  return normalizedRecords
}

function aggregateNormalizedTurnFileChanges(records: ChatTurnFileChangeRecord[]): AggregatedTurnFileChange[] {
  const byPath = new Map<string, ChatTurnFileChangeRecord[]>()
  for (const record of records) {
    const bucket = byPath.get(record.path) ?? []
    bucket.push(record)
    byPath.set(record.path, bucket)
  }

  return Array.from(byPath.entries()).map(([path, pathRecords]) => {
    const sorted = pathRecords.slice().sort((left, right) => left.seq - right.seq)
    const latest = sorted[sorted.length - 1]
    if (!latest) {
      throw new Error(`Expected turn file change records for ${path}`)
    }
    const patchSections = sorted
      .map((record) => record.patch)
      .filter((patch): patch is string => typeof patch === 'string' && patch.length > 0)
    const displayDiffSections = sorted
      .map((record) => record.displayDiff)
      .filter((displayDiff): displayDiff is string => typeof displayDiff === 'string' && displayDiff.length > 0)
    const displayDiff = displayDiffSections.length > 0 ? displayDiffSections.join('\n') : null
    const firstChangedLine = sorted.find((record) => record.firstChangedLine !== null)?.firstChangedLine ?? null
    const status = statusFromRecord(latest)
    // Records persisted before patch synthesis existed may carry only a
    // line-numbered display diff; render that instead of an error row.
    const patch = patchSections.length > 0
      ? patchSections.join('\n')
      : (displayDiff
          ? createPatchFromDisplayDiff(
              path,
              status === 'added' ? 'add' : status === 'deleted' ? 'delete' : 'modify',
              displayDiff,
              firstChangedLine ?? undefined,
            ) ?? null
          : null)
    const additions = sorted.reduce((total, record) => total + record.additions, 0)
    const deletions = sorted.reduce((total, record) => total + record.deletions, 0)
    const revisionParts = sorted.flatMap((record) => [
      record.eventId,
      String(record.seq),
      record.status,
      record.patch ?? '',
      record.displayDiff ?? '',
      String(record.firstChangedLine ?? ''),
    ])
    return {
      path,
      status,
      additions,
      deletions,
      isBinary: sorted.some((record) => record.isBinary),
      patch,
      displayDiff,
      firstChangedLine,
      revision: hashRevision([path, ...revisionParts]),
      changedBytes: patch === null ? null : Buffer.byteLength(patch, 'utf8'),
      seq: latest.seq,
    }
  }).sort((left, right) => {
    if (left.seq !== right.seq) return left.seq - right.seq
    return left.path.localeCompare(right.path, undefined, { numeric: true, sensitivity: 'base' })
  })
}

function toEnumerateFile(file: AggregatedTurnFileChange): ProjectGitBranchDiffEnumerateFile {
  return {
    path: file.path,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    hasLineStats: true,
    baseBlobOid: null,
    currentBlobOid: null,
    isBinary: file.isBinary,
    revision: file.revision,
    changedBytes: file.changedBytes,
    maxChangedLineBytes: null,
    patchHunkStats: null,
    firstChangedLine: file.firstChangedLine,
  }
}

function loadAggregatedTurnFiles(projectPath: string, turnId: string): AggregatedTurnFileChange[] {
  const scopedRecords = chatTurnService.getFileChangesForTurn(turnId, projectPath)
  const allTurnRecords = scopedRecords.length > 0
    ? scopedRecords
    : chatTurnService.getFileChangesForTurn(turnId, null)
  const usedUnscopedFallback = scopedRecords.length === 0 && allTurnRecords.length > 0
  const normalizedRecords = normalizeAndDedupeTurnFileChanges(allTurnRecords)
  const aggregated = aggregateNormalizedTurnFileChanges(normalizedRecords)
  logTurnDiffDebug('load-turn-files', {
    projectPath,
    turnId,
    scopedRecordCount: scopedRecords.length,
    recordCount: allTurnRecords.length,
    usedUnscopedFallback,
    normalizedRecordCount: normalizedRecords.length,
    dedupedRecordCount: allTurnRecords.length - normalizedRecords.length,
    fileCount: aggregated.length,
    paths: aggregated.map((file) => file.path).slice(0, 25),
    filesWithPatch: aggregated.filter((file) => Boolean(file.patch)).length,
    filesWithDisplayDiff: aggregated.filter((file) => Boolean(file.displayDiff)).length,
  })
  return aggregated
}

export async function enumerateTurnDiff(
  rawProjectPath: string,
  rawTurnId: string,
): Promise<ProjectGitTurnDiffEnumerateResponse> {
  const projectPath = normalizeProjectPath(rawProjectPath)
  const turnId = normalizeTurnId(rawTurnId)

  if (!projectPath || !turnId) {
    logTurnDiffDebug('enumerate:invalid-request', {
      projectPath,
      turnId,
      missingProjectPath: !projectPath,
      missingTurnId: !turnId,
    })
    return {
      success: false,
      projectPath,
      turnId,
      isGitRepository: false,
      files: [],
      error: !projectPath ? 'Project folder was not found.' : 'Missing chat turn.',
      errorType: !projectPath ? 'not-git-repository' : 'git-command-failed',
    }
  }

  const files = loadAggregatedTurnFiles(projectPath, turnId).map(toEnumerateFile)
  logTurnDiffDebug('enumerate:success', {
    projectPath,
    turnId,
    fileCount: files.length,
    paths: files.map((file) => file.path).slice(0, 25),
  })
  return {
    success: true,
    projectPath,
    turnId,
    isGitRepository: true,
    files,
  }
}

export async function readTurnDiffFiles(
  rawProjectPath: string,
  rawTurnId: string,
  requests: ProjectGitBranchDiffFilesItemRequest[],
): Promise<ProjectGitTurnDiffFilesResponse> {
  const projectPath = normalizeProjectPath(rawProjectPath)
  const turnId = normalizeTurnId(rawTurnId)
  const files = Array.isArray(requests) ? requests : []

  if (!projectPath || !turnId) {
    const error = !projectPath ? 'Project folder was not found.' : 'Missing chat turn.'
    logTurnDiffDebug('files:invalid-request', {
      projectPath,
      turnId,
      requestCount: files.length,
      missingProjectPath: !projectPath,
      missingTurnId: !turnId,
    })
    return {
      success: false,
      projectPath,
      files: files.map((file) => ({
        success: false,
        projectPath,
        path: file.path,
        mode: file.mode ?? 'branch',
        baseBlobOid: file.baseBlobOid ?? null,
        patch: null,
        baseContent: null,
        currentContent: null,
        isBinary: false,
        error,
        errorType: !projectPath ? 'not-git-repository' : 'git-command-failed',
      })),
      error,
      errorType: !projectPath ? 'not-git-repository' : 'git-command-failed',
    }
  }

  const byPath = new Map(loadAggregatedTurnFiles(projectPath, turnId).map((file) => [file.path, file]))
  logTurnDiffDebug('files:request', {
    projectPath,
    turnId,
    requestCount: files.length,
    requestedPaths: files.map((file) => file.path).slice(0, 25),
    availablePaths: Array.from(byPath.keys()).slice(0, 25),
  })
  return {
    success: true,
    projectPath,
    files: files.map((file) => {
      const path = normalizeProjectRelativePath(file.path) ?? file.path
      const change = byPath.get(path)
      if (!change) {
        return {
          success: false,
          projectPath,
          path,
          mode: file.mode ?? 'branch',
          baseBlobOid: file.baseBlobOid ?? null,
          patch: null,
          baseContent: null,
          currentContent: null,
          isBinary: false,
          error: 'No edit event was recorded for this file in the selected turn.',
          errorType: 'git-command-failed',
        }
      }
      if (change.isBinary) {
        return {
          success: true,
          projectPath,
          path,
          mode: file.mode ?? 'branch',
          baseBlobOid: null,
          patch: null,
          baseContent: null,
          currentContent: null,
          isBinary: true,
          displayDiff: change.displayDiff,
          firstChangedLine: change.firstChangedLine,
        }
      }
      if (!change.patch) {
        return {
          success: false,
          projectPath,
          path,
          mode: file.mode ?? 'branch',
          baseBlobOid: null,
          patch: null,
          baseContent: null,
          currentContent: null,
          isBinary: false,
          error: 'The edit event did not include a renderable patch for this file.',
          errorType: 'git-command-failed',
        }
      }
      return {
        success: true,
        projectPath,
        path,
        mode: file.mode ?? 'branch',
        baseBlobOid: null,
        patch: change.patch,
        baseContent: null,
        currentContent: null,
        isBinary: false,
        displayDiff: change.displayDiff,
        firstChangedLine: change.firstChangedLine,
      }
    }),
  }
}
