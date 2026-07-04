import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Probe file used to validate that a candidate `memories/` directory actually
// contains the reference prompt templates (and is not e.g. a user data folder).
const TEMPLATE_PROBE = path.join('read', 'templates', 'memories', 'read_path.md')
const MAX_WALK_UP_DEPTH = 8

let cachedReferenceRoot: string | null | undefined
const warnedFallbackTemplates = new Set<string>()

function findMemoriesRootFrom(startDir: string): string | null {
  let current = startDir
  for (let depth = 0; depth < MAX_WALK_UP_DEPTH; depth++) {
    const candidate = path.join(current, 'memories')
    if (existsSync(path.join(candidate, TEMPLATE_PROBE))) return candidate
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

function resolveReferenceRoot(): string | null {
  if (cachedReferenceRoot !== undefined) return cachedReferenceRoot

  // Packaged app: templates are shipped via electron-builder extraResources.
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const resourcesCandidate = resourcesPath
    ? path.join(resourcesPath, 'memories')
    : null
  if (resourcesCandidate && existsSync(path.join(resourcesCandidate, TEMPLATE_PROBE))) {
    cachedReferenceRoot = resourcesCandidate
    return cachedReferenceRoot
  }

  // Dev / tests: walk up from this module (sol/src or sol/out) and from cwd to
  // the repo root, which owns the canonical `memories/` template folder.
  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  cachedReferenceRoot = findMemoriesRootFrom(moduleDir) ?? findMemoriesRootFrom(process.cwd())
  return cachedReferenceRoot
}

function warnFallbackTemplate(relativePath: string, reason: string): void {
  if (warnedFallbackTemplates.has(relativePath)) return
  warnedFallbackTemplates.add(relativePath)
  console.warn(`[sol-memory] using degraded fallback prompt for ${relativePath}: ${reason}`)
}

export function readReferenceTemplate(relativePath: string, fallback: string): string {
  const referenceRoot = resolveReferenceRoot()
  if (!referenceRoot) {
    warnFallbackTemplate(relativePath, 'reference memories template root not found')
    return fallback
  }
  const filePath = path.join(referenceRoot, relativePath)
  if (existsSync(filePath)) {
    try {
      return readFileSync(filePath, 'utf8')
    } catch (error) {
      warnFallbackTemplate(relativePath, `failed to read ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
      return fallback
    }
  }
  warnFallbackTemplate(relativePath, `${filePath} does not exist`)
  return fallback
}

export function renderTemplate(source: string, values: Record<string, string>): string {
  return source.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match
  })
}
