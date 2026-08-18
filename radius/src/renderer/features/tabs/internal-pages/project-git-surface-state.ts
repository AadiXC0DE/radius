import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'

const STORAGE_KEY = 'browser-shell.project-git.surface-state.v1'
const CHANGE_EVENT = 'browser-shell:project-git-surface-state-changed'

type ProjectGitSurfaceStatusCache = Record<string, {
  response: ProjectGitStatusResponse
  updatedAt: number
}>

function normalizeProjectPath(projectPath: string | null | undefined): string | null {
  const normalized = projectPath?.trim()
  return normalized || null
}

function readCache(): ProjectGitSurfaceStatusCache {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const cache: ProjectGitSurfaceStatusCache = {}
    for (const [projectPath, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!projectPath || !value || typeof value !== 'object') continue
      const record = value as Partial<ProjectGitSurfaceStatusCache[string]>
      if (!record.response || typeof record.updatedAt !== 'number') continue
      cache[projectPath] = {
        response: record.response,
        updatedAt: record.updatedAt,
      }
    }
    return cache
  } catch {
    return {}
  }
}

function writeCache(cache: ProjectGitSurfaceStatusCache): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  } catch {
    // Best effort. A missed cache write only means the next page hydration
    // waits for a live git refresh.
  }
}

function dispatchProjectGitSurfaceStatusChanged(projectPath: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { projectPath } }))
}

export function cacheProjectGitSurfaceStatus(response: ProjectGitStatusResponse): void {
  const projectPath = normalizeProjectPath(response.projectPath)
  if (!projectPath) return
  const cache = readCache()
  cache[projectPath] = {
    response,
    updatedAt: Date.now(),
  }
  writeCache(cache)
  dispatchProjectGitSurfaceStatusChanged(projectPath)
}

export function getCachedProjectGitSurfaceStatus(
  projectPath: string | null | undefined,
): { response: ProjectGitStatusResponse; updatedAt: number } | null {
  const normalized = normalizeProjectPath(projectPath)
  if (!normalized) return null
  return readCache()[normalized] ?? null
}

export function subscribeProjectGitSurfaceStatus(
  listener: (projectPath: string) => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<{ projectPath?: string }>).detail
    const projectPath = normalizeProjectPath(detail?.projectPath)
    if (projectPath) listener(projectPath)
  }
  window.addEventListener(CHANGE_EVENT, handleChange)
  return () => window.removeEventListener(CHANGE_EVENT, handleChange)
}
