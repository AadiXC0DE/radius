import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Normalizes a git remote URL into a canonical cross-machine `project_key`
 * (e.g. `github.com/sandbox-technologies/inspector`) so local Mac paths and
 * ephemeral Cloud Mac paths share the same cloud memory & transcript namespace.
 */
export function normalizeGitRemoteToProjectKey(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return null
  let host = ''
  let repoPath = ''

  // SCP-style: git@github.com:org/repo.git
  const scpMatch = trimmed.match(/^(?:[^@\s]+@)?([A-Za-z0-9.-]+):([^/\s].*)$/u)
  if (scpMatch && !trimmed.includes('://')) {
    host = scpMatch[1] ?? ''
    repoPath = scpMatch[2] ?? ''
  } else {
    try {
      const parsed = new URL(trimmed)
      host = parsed.hostname
      repoPath = parsed.pathname.replace(/^\/+/u, '')
    } catch {
      return null
    }
  }

  const cleanHost = host.toLowerCase().replace(/[^a-z0-9.-]/gu, '')
  const cleanRepo = repoPath
    .replace(/\.git$/iu, '')
    .replace(/^\/+|\/+$/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9._/-]/gu, '-')
    .replace(/\/{2,}/gu, '/')
  if (!cleanHost || !cleanRepo || cleanRepo.includes('..')) return null
  const key = `${cleanHost}/${cleanRepo}`
  return key.length <= 200 ? key : key.slice(0, 200)
}

/**
 * Resolves the folder Claude Code keys a project's `memory/` directory by:
 * the main repository root (shared across git worktrees), or `cwd` outside git.
 */
export async function resolveMemoryProjectRoot(
  cwd: string,
  options: { gitCommonDir?: (dir: string) => Promise<string | null> } = {},
): Promise<string> {
  const readCommonDir = options.gitCommonDir ?? (async (dir: string) => {
    try {
      const { stdout } = await execFileAsync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 3_000 })
      return stdout.trim() || null
    } catch {
      return null
    }
  })
  const common = await readCommonDir(cwd)
  if (common && path.basename(common) === '.git') return path.dirname(common)
  return path.resolve(cwd)
}

/**
 * Resolves the canonical `project_key` for a workspace folder:
 * - Normalized `origin` git remote URL for git repositories (`github.com/org/repo`)
 * - `'global'` for the user's home directory
 * - Deterministic `local/<basename>-<hash>` fallback for non-git project folders
 */
export async function resolveProjectKey(
  cwd: string,
  options: {
    homeDir?: string
    gitRemoteOrigin?: (dir: string) => Promise<string | null>
  } = {},
): Promise<string> {
  const resolvedCwd = path.resolve(cwd)
  const home = path.resolve(options.homeDir ?? homedir())
  if (resolvedCwd === home) return 'global'

  const readOrigin = options.gitRemoteOrigin ?? (async (dir: string) => {
    try {
      const { stdout } = await execFileAsync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { timeout: 3_000 })
      return stdout.trim() || null
    } catch {
      return null
    }
  })

  const origin = await readOrigin(resolvedCwd)
  if (origin) {
    const normalized = normalizeGitRemoteToProjectKey(origin)
    if (normalized) return normalized
  }

  const base = path.basename(resolvedCwd).toLowerCase().replace(/[^a-z0-9._-]/gu, '-').replace(/^-+|-+$/gu, '') || 'workspace'
  const hash = createHash('sha256').update(resolvedCwd).digest('hex').slice(0, 8)
  return `local/${base.slice(0, 64)}-${hash}`
}
