import type {
  BrowserShellListWorkspaceFilesRequest,
  BrowserShellListWorkspaceFilesResponse,
  BrowserShellWorkspaceFileEntry,
} from '@shared/files/contracts'

export type BrowserShellMentionWorkspaceRoot = {
  path: string
  label?: string
}

export type WorkspaceFileMentionResult = BrowserShellWorkspaceFileEntry & {
  rootPath: string
  rootLabel: string
  score: number
}

/**
 * Optional harness-owned search adapter. A provider can expose its native
 * file-search semantics here; throwing cleanly falls back to Radius's shared,
 * git-aware enumeration and scorer.
 */
export interface WorkspaceFileMentionSearchBackend {
  search(options: {
    roots: readonly BrowserShellMentionWorkspaceRoot[]
    query: string
    limit: number
  }): Promise<WorkspaceFileMentionResult[]>
}

type ListWorkspaceFiles = (
  request: BrowserShellListWorkspaceFilesRequest,
) => Promise<BrowserShellListWorkspaceFilesResponse>

type CachedWorkspaceFiles = {
  expiresAt: number
  promise: Promise<BrowserShellWorkspaceFileEntry[]>
}

const CACHE_TTL_MS = 10_000
const DEFAULT_RESULT_LIMIT = 20
const cache = new Map<string, CachedWorkspaceFiles>()

function normalize(value: string): string {
  const trimmed = value.trim()
  return (trimmed.includes('\\') ? trimmed.replace(/\\/g, '/') : trimmed).toLocaleLowerCase()
}

function fileName(path: string): string {
  const normalized = path.includes('\\') ? path.replace(/\\/g, '/') : path
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized
}

function subsequenceScore(candidate: string, query: string): number | null {
  let queryIndex = 0
  let firstMatch = -1
  let previousMatch = -2
  let gaps = 0
  let consecutive = 0

  for (let candidateIndex = 0; candidateIndex < candidate.length && queryIndex < query.length; candidateIndex += 1) {
    if (candidate[candidateIndex] !== query[queryIndex]) continue
    if (firstMatch === -1) firstMatch = candidateIndex
    if (candidateIndex === previousMatch + 1) consecutive += 1
    else if (previousMatch >= 0) gaps += candidateIndex - previousMatch - 1
    previousMatch = candidateIndex
    queryIndex += 1
  }

  if (queryIndex !== query.length) return null
  return 350 - firstMatch * 3 - gaps * 2 + consecutive * 4
}

export type PreparedWorkspaceFileMentionQuery = { query: string; tokens: string[] }

/** Normalize a query once so a search can score many paths against it. */
export function prepareWorkspaceFileMentionQuery(rawQuery: string): PreparedWorkspaceFileMentionQuery {
  const query = normalize(rawQuery)
  return { query, tokens: query.split(/[\s/]+/u).filter(Boolean) }
}

/**
 * Small, deterministic fuzzy scorer optimized for file paths. Basename
 * matches outrank directory-only matches, while subsequences keep queries
 * such as `bsmi` useful for `browser-shell-mention-input.ts`.
 */
export function scoreWorkspaceFileMention(path: string, rawQuery: string): number | null {
  return scorePreparedWorkspaceFileMention(path, prepareWorkspaceFileMentionQuery(rawQuery))
}

export function scorePreparedWorkspaceFileMention(
  path: string,
  { query, tokens }: PreparedWorkspaceFileMentionQuery,
): number | null {
  const normalizedPath = normalize(path)
  const basename = fileName(normalizedPath)
  const depth = normalizedPath.split('/').length - 1

  if (!query) return 100 - depth * 4 - normalizedPath.length / 100
  if (basename === query) return 1_000 - depth
  if (basename.startsWith(query)) return 900 - basename.length / 10 - depth

  const basenameIndex = basename.indexOf(query)
  if (basenameIndex >= 0) return 800 - basenameIndex * 4 - basename.length / 10 - depth

  const pathIndex = normalizedPath.indexOf(query)
  if (pathIndex >= 0) return 650 - pathIndex - depth * 2

  if (tokens.length > 1 && tokens.every((token) => normalizedPath.includes(token))) {
    return 500 - depth * 2 - normalizedPath.length / 100
  }

  return subsequenceScore(basename, query) ?? subsequenceScore(normalizedPath, query)
}

function defaultListWorkspaceFiles(
  request: BrowserShellListWorkspaceFilesRequest,
): Promise<BrowserShellListWorkspaceFilesResponse> {
  return window.browserShell.listWorkspaceFiles(request)
}

async function filesForRoot(
  rootPath: string,
  listWorkspaceFiles: ListWorkspaceFiles,
): Promise<BrowserShellWorkspaceFileEntry[]> {
  const now = Date.now()
  const cached = cache.get(rootPath)
  if (cached && cached.expiresAt > now) return cached.promise

  const promise = listWorkspaceFiles({ rootPath }).then((response) => {
    if (!response.success) return []
    return response.files
  }).catch(() => {
    cache.delete(rootPath)
    return []
  })
  cache.set(rootPath, { expiresAt: now + CACHE_TTL_MS, promise })
  return promise
}

export async function searchWorkspaceFileMentions(options: {
  roots: readonly BrowserShellMentionWorkspaceRoot[]
  query?: string
  limit?: number
  listWorkspaceFiles?: ListWorkspaceFiles
  preferredBackend?: WorkspaceFileMentionSearchBackend
}): Promise<WorkspaceFileMentionResult[]> {
  const listWorkspaceFiles = options.listWorkspaceFiles ?? defaultListWorkspaceFiles
  const roots = options.roots.filter((root) => root.path.trim())
  const limit = Math.max(1, Math.floor(options.limit ?? DEFAULT_RESULT_LIMIT))
  if (options.preferredBackend) {
    try {
      return (await options.preferredBackend.search({
        roots,
        query: options.query ?? '',
        limit,
      })).slice(0, limit)
    } catch {
      // Provider-native discovery is an optimization. Radius's shared search is
      // always the compatibility baseline for Codex, Cursor, and Claude.
    }
  }
  const seenPaths = new Set<string>()
  const results: WorkspaceFileMentionResult[] = []
  // Prepared on first use, exactly where the per-path scorer used to read it.
  let query: PreparedWorkspaceFileMentionQuery | undefined

  await Promise.all(roots.map(async (root) => {
    const rootPath = root.path.trim()
    const rootLabel = root.label?.trim() || fileName(rootPath)
    const files = await filesForRoot(rootPath, listWorkspaceFiles)
    for (const file of files) {
      if (seenPaths.has(file.absolutePath)) continue
      seenPaths.add(file.absolutePath)
      query ??= prepareWorkspaceFileMentionQuery(options.query ?? '')
      const score = scorePreparedWorkspaceFileMention(file.path, query)
      if (score === null) continue
      results.push({ ...file, rootPath, rootLabel, score })
    }
  }))

  return results
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
    .slice(0, limit)
}

export function clearWorkspaceFileMentionSearchCache(): void {
  cache.clear()
}
