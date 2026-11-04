import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, readdir, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import type { BrowserShellListWorkspaceFilesRequest, BrowserShellListWorkspaceFilesResponse } from '@shared/files/contracts'
import { prepareFilePickerQuery, scorePreparedFilePickerPath } from '@shared/files/file-picker'

const exec = promisify(execFile)
const MAX_INDEX = 200_000
const SKIP = new Set(['.git', 'node_modules', '.next', '.nuxt', '.turbo', '.cache', '.vercel', 'dist', 'build', 'out', 'coverage', 'vendor'])
type Index = { paths: string[]; truncated: boolean; source: 'git' | 'scan' }
const cache = new Map<string, { expires: number; value: Promise<Index> }>()
const inside = (path: string) => Boolean(path) && !isAbsolute(path) && path !== '..' && !path.startsWith('../')

async function scan(root: string): Promise<Index> {
  const queue = [''], paths: string[] = []
  const deadline = Date.now() + 8000
  let visited = 0
  while (queue.length && paths.length < MAX_INDEX) {
    if (Date.now() > deadline || ++visited > MAX_INDEX) return { paths, truncated: true, source: 'scan' }
    const directory = queue.shift() ?? ''
    const entries = await readdir(resolve(root, directory), { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const path = directory ? `${directory}/${entry.name}` : entry.name
      if (entry.isDirectory() && !SKIP.has(entry.name)) queue.push(path)
      else if (entry.isFile()) paths.push(path)
      if (paths.length >= MAX_INDEX) break
    }
  }
  return { paths, truncated: paths.length >= MAX_INDEX || queue.length > 0, source: 'scan' }
}

async function index(root: string): Promise<Index> {
  try {
    await exec('git', ['-C', root, 'rev-parse', '--show-toplevel'], { timeout: 3000 })
  } catch { return scan(root) }
  // A Git failure must not silently search ignored build trees instead.
  const { stdout } = await exec('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 8000 })
  const all = [...new Set(stdout.split('\0').filter(path => inside(path) && !path.split('/').includes('.git')))]
  return { paths: all.slice(0, MAX_INDEX), truncated: all.length > MAX_INDEX, source: 'git' }
}

/** No shell interpolation, repository contents, or symlink traversal during indexing. */
export async function searchWorkspaceFiles(request: BrowserShellListWorkspaceFilesRequest): Promise<BrowserShellListWorkspaceFilesResponse> {
  const root = typeof request.rootPath === 'string' && isAbsolute(request.rootPath) ? resolve(request.rootPath) : ''
  try {
    if (!root || typeof request.query !== 'string' || request.query.length > 4096) throw new Error('An absolute workspace and a valid query are required.')
    if (!(await stat(root)).isDirectory()) throw new Error('Workspace is not a directory.')
    let cached = cache.get(root)
    if (!cached || cached.expires <= Date.now()) {
      const oldest = cache.keys().next().value
      if (cache.size >= 8 && oldest) cache.delete(oldest)
      const value = index(root)
      cached = { expires: Date.now() + 10_000, value }
      cache.set(root, cached)
      void value.catch(() => { if (cache.get(root)?.value === value) cache.delete(root) })
    }
    const listing = await cached.value
    const limit = Math.min(100, Math.max(1, Math.floor(request.maxFiles ?? 50) || 50))
    const query = prepareFilePickerQuery(request.query)
    const ranked = listing.paths.flatMap(path => {
      const score = scorePreparedFilePickerPath(path, query)
      return score === null ? [] : [{ path, score }]
    }).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    const files: Array<{ path: string; absolutePath: string }> = []
    // Tracked deletions, symlinks and submodules are not openable file results.
    for (const candidate of ranked) {
      const absolutePath = resolve(root, candidate.path)
      if (!inside(relative(root, absolutePath))) continue
      const info = await lstat(absolutePath).catch(() => null)
      if (info?.isFile()) files.push({ path: candidate.path, absolutePath })
      if (files.length >= limit) break
    }
    return { success: true, rootPath: root, files, truncated: listing.truncated, source: listing.source }
  } catch (error) {
    return { success: false, rootPath: root, files: [], error: error instanceof Error ? error.message : String(error) }
  }
}

export function clearWorkspaceFileSearchCache(): void { cache.clear() }
