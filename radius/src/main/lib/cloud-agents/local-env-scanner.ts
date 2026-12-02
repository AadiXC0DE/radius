import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type {
  CloudEnvironmentManifest,
  CloudEnvironmentVarMetadata,
  CloudEnvironmentVarShape,
} from '@inspector/contracts/cloud-agents'

export type EnvVarPrefixHint =
  | 'phc_'
  | 'sk_live_'
  | 'sk_test_'
  | 'pk_live_'
  | 'pk_test_'
  | 'ghp_'
  | 'gho_'
  | 'github_pat_'
  | 'npm_'
  | 'sntrys_'
  | 'xoxb_'
  | 'AKIA'

export type EnvVarFileHint =
  | '.env'
  | '.env.local'
  | '.env.development'
  | '.env.production'
  | '.env.test'

export interface SafeEnvVarDescriptor {
  name: string
  shape: CloudEnvironmentVarShape
  prefixHint?: EnvVarPrefixHint
  fileHint?: EnvVarFileHint
}

export interface LocalScannedEnvVar {
  targetFile: string
  varName: string
  value: string
  shape: CloudEnvironmentVarShape
  prefixHint?: EnvVarPrefixHint
  fileHint?: EnvVarFileHint
}

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  '.turbo',
  'dist',
  'build',
  'out',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.cache',
])
const SKIP_ENV_SUFFIXES = ['.example', '.sample', '.template', '.dist', '.schema']
const ALLOWED_FILE_HINTS = new Set<string>([
  '.env',
  '.env.local',
  '.env.development',
  '.env.production',
  '.env.test',
])

const KNOWN_PREFIXES: readonly EnvVarPrefixHint[] = [
  'github_pat_',
  'sk_live_',
  'sk_test_',
  'pk_live_',
  'pk_test_',
  'sntrys_',
  'phc_',
  'ghp_',
  'gho_',
  'npm_',
  'xoxb_',
  'AKIA',
]

const MAX_ENV_FILE_BYTES = 256 * 1024
const MAX_SCAN_DEPTH = 2
const MAX_SCANNED_VARS = 200

const DB_URI_RE = /^(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|clickhouse):\/\//i
const PEM_RE = /-----BEGIN [A-Z0-9 ]+-----/
const WEBHOOK_URL_RE = /^https?:\/\/(?:(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/|hooks\.slack\.com\/services\/|[^/\s]+\.webhook\.office\.com\/)/i
const PUBLIC_URL_RE = /^https?:\/\/[^\s]+$/i
const BOOL_OR_NUM_RE = /^(?:true|false|yes|no|on|off|-?\d+(?:\.\d+)?)$/i

function shannonEntropy(value: string): number {
  if (!value) return 0
  const counts = new Map<string, number>()
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  let entropy = 0
  for (const count of counts.values()) {
    const p = count / value.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

export function detectPrefixHint(value: string): EnvVarPrefixHint | undefined {
  for (const prefix of KNOWN_PREFIXES) {
    if (value.startsWith(prefix)) return prefix
  }
  return undefined
}

export function detectEnvVarShape(rawValue: string): {
  shape: CloudEnvironmentVarShape
  prefixHint?: EnvVarPrefixHint
} {
  const value = rawValue.trim()
  if (!value) return { shape: 'empty' }

  const prefixHint = detectPrefixHint(value)
  if (PEM_RE.test(value)) {
    return { shape: 'pem_or_cert', ...(prefixHint ? { prefixHint } : {}) }
  }
  if (DB_URI_RE.test(value)) {
    return { shape: 'db_uri', ...(prefixHint ? { prefixHint } : {}) }
  }
  if (WEBHOOK_URL_RE.test(value)) {
    return { shape: 'webhook_url', ...(prefixHint ? { prefixHint } : {}) }
  }
  if (PUBLIC_URL_RE.test(value)) {
    try {
      const parsed = new URL(value)
      if (parsed.username || parsed.password) {
        return { shape: 'webhook_url', ...(prefixHint ? { prefixHint } : {}) }
      }
      const pathSegments = parsed.pathname.split('/').filter(Boolean)
      const hasHighEntropySegment = pathSegments.some(
        (seg) => seg.length >= 24 && shannonEntropy(seg) >= 3.6,
      )
      if (hasHighEntropySegment) {
        return { shape: 'webhook_url', ...(prefixHint ? { prefixHint } : {}) }
      }
      return { shape: 'public_url', ...(prefixHint ? { prefixHint } : {}) }
    } catch {
      // Fall through to token/plain classification
    }
  }
  if (BOOL_OR_NUM_RE.test(value)) {
    return { shape: 'boolean_or_number' }
  }

  // Long base64 blobs (>500 chars with no spaces) are usually certs/keys.
  if (value.length >= 512 && /^[A-Za-z0-9+/=\r\n_-]+$/.test(value) && shannonEntropy(value) >= 4.2) {
    return { shape: 'pem_or_cert', ...(prefixHint ? { prefixHint } : {}) }
  }

  if (
    prefixHint
    || (value.length >= 16 && !/\s/.test(value) && shannonEntropy(value) >= 3.35)
  ) {
    return { shape: 'high_entropy_token', ...(prefixHint ? { prefixHint } : {}) }
  }

  return { shape: 'plain_string', ...(prefixHint ? { prefixHint } : {}) }
}

/**
 * Parses `.env` text into ordered `[varName, value]` pairs (last occurrence wins per file).
 * Supports `export KEY=VALUE`, single/double-quoted values, inline comments on unquoted lines,
 * and double-quoted multiline values.
 */
export function parseDotEnvText(raw: string): Array<{ varName: string; value: string }> {
  const entries = new Map<string, string>()
  const text = raw.replace(/\r\n?/g, '\n')
  let idx = 0
  const len = text.length

  while (idx < len) {
    // Skip leading blank lines and whitespace
    while (idx < len && (text[idx] === ' ' || text[idx] === '\t' || text[idx] === '\n')) {
      idx += 1
    }
    if (idx >= len) break

    // Comment line
    if (text[idx] === '#') {
      while (idx < len && text[idx] !== '\n') idx += 1
      continue
    }

    // Read up to '=' or '\n'
    const lineStart = idx
    let eqIdx = -1
    while (idx < len && text[idx] !== '\n') {
      if (text[idx] === '=' && eqIdx === -1) eqIdx = idx
      idx += 1
    }
    const lineEnd = idx
    if (eqIdx === -1) continue

    let key = text.slice(lineStart, eqIdx).trim()
    if (key.startsWith('export ')) {
      key = key.slice(7).trim()
    }
    if (!ENV_VAR_NAME_RE.test(key)) continue

    let valStart = eqIdx + 1
    while (valStart < lineEnd && (text[valStart] === ' ' || text[valStart] === '\t')) {
      valStart += 1
    }

    const firstChar = valStart < lineEnd ? text[valStart] : ''
    if (firstChar === '"' || firstChar === '\'') {
      const quote = firstChar
      let cursor = valStart + 1
      let out = ''
      while (cursor < len) {
        const ch = text[cursor]
        if (quote === '"' && ch === '\\' && cursor + 1 < len) {
          const next = text[cursor + 1]
          if (next === 'n') out += '\n'
          else if (next === 'r') out += '\r'
          else if (next === 't') out += '\t'
          else if (next === '"' || next === '\\') out += next
          else out += `\\${next}`
          cursor += 2
          continue
        }
        if (ch === quote) {
          cursor += 1
          break
        }
        out += ch
        cursor += 1
      }
      // Advance idx to end of the line where the closing quote landed
      while (cursor < len && text[cursor] !== '\n') cursor += 1
      idx = cursor
      entries.set(key, out)
    } else {
      let rawVal = text.slice(valStart, lineEnd)
      const hashComment = rawVal.search(/\s+#/)
      if (hashComment !== -1) {
        rawVal = rawVal.slice(0, hashComment)
      }
      entries.set(key, rawVal.trim())
    }
  }

  return [...entries.entries()].map(([varName, value]) => ({ varName, value }))
}

function isCandidateEnvFilename(filename: string): boolean {
  if (filename !== '.env' && !filename.startsWith('.env.')) return false
  const lower = filename.toLowerCase()
  if (SKIP_ENV_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return false
  return /^\.env(?:\.[A-Za-z0-9._-]+)?$/.test(filename)
}

export interface ScanProjectEnvResult {
  vars: LocalScannedEnvVar[]
  truncated: boolean
  skippedDeepDirs: boolean
  warnings: string[]
}

export function scanProjectEnvFilesWithMeta(projectPath: string): ScanProjectEnvResult {
  let rootReal: string
  try {
    rootReal = realpathSync(projectPath)
  } catch {
    return { vars: [], truncated: false, skippedDeepDirs: false, warnings: [] }
  }

  const foundFiles: Array<{ relPath: string; absPath: string; fileHint?: EnvVarFileHint }> = []
  let skippedDeepDirs = false

  const walk = (dirAbs: string, relPrefix: string, depth: number): void => {
    let dirents
    try {
      dirents = readdirSync(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of dirents) {
      if (entry.isSymbolicLink()) continue
      const childAbs = path.join(dirAbs, entry.name)
      const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
        if (depth >= MAX_SCAN_DEPTH) {
          skippedDeepDirs = true
          continue
        }
        walk(childAbs, childRel, depth + 1)
        continue
      }

      if (!entry.isFile() || !isCandidateEnvFilename(entry.name)) continue
      try {
        const stat = lstatSync(childAbs)
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ENV_FILE_BYTES) continue
        const fileReal = realpathSync(childAbs)
        const relFromRoot = path.relative(rootReal, fileReal)
        if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) continue
        const fileHint = ALLOWED_FILE_HINTS.has(entry.name)
          ? (entry.name as EnvVarFileHint)
          : undefined
        foundFiles.push({ relPath: childRel, absPath: childAbs, ...(fileHint ? { fileHint } : {}) })
      } catch {
        // Ignore unreadable files
      }
    }
  }

  walk(rootReal, '', 0)

  const results: LocalScannedEnvVar[] = []
  let truncated = false
  for (const file of foundFiles) {
    let raw: string
    try {
      raw = readFileSync(file.absPath, 'utf8')
    } catch {
      continue
    }
    const parsed = parseDotEnvText(raw)
    for (const { varName, value } of parsed) {
      if (results.length >= MAX_SCANNED_VARS) {
        truncated = true
        break
      }
      const { shape, prefixHint } = detectEnvVarShape(value)
      results.push({
        targetFile: file.relPath,
        varName,
        value,
        shape,
        ...(prefixHint ? { prefixHint } : {}),
        ...(file.fileHint ? { fileHint: file.fileHint } : {}),
      })
    }
    if (truncated) break
  }

  const warnings: string[] = []
  if (truncated) {
    warnings.push(`Stopped scanning after ${MAX_SCANNED_VARS} variables; additional .env entries were not included.`)
  }
  if (skippedDeepDirs) {
    warnings.push(`Skipped nested directories deeper than ${MAX_SCAN_DEPTH} levels; check subdirectories if any .env files are missing.`)
  }

  return { vars: results, truncated, skippedDeepDirs, warnings }
}

export function scanProjectEnvFiles(projectPath: string): LocalScannedEnvVar[] {
  return scanProjectEnvFilesWithMeta(projectPath).vars
}

export function computeLocalEnvValueDigest(input: {
  workosUserId: string
  projectKey: string
  targetFile: string
  varName: string
  value: string
}): string {
  return createHash('sha256')
    .update(
      `radius-env-digest-v1:${input.workosUserId}:${input.projectKey}:${input.targetFile}:${input.varName}:${input.value}`,
    )
    .digest('hex')
}

export function extractJwtSub(token: string | null | undefined): string | null {
  if (!token) return null
  const parts = token.split('.')
  const payloadPart = parts.length === 3 ? parts[1] : undefined
  if (!payloadPart) return null
  try {
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as { sub?: unknown }
    return typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : null
  } catch {
    return null
  }
}

export interface DiffedEnvVar {
  scanned: LocalScannedEnvVar
  saved: CloudEnvironmentVarMetadata | null
  isNew: boolean
  shapeChanged: boolean
  valueChanged: boolean
  needsClassification: boolean
}

/**
 * Compares locally scanned `.env*` variables against an existing Cloud Environment manifest.
 * Only brand-new variables (or variables whose value shape changed) need Jev classification;
 * unchanged or value-rotated variables reuse their saved placement and allowedHosts with 0 Jev calls.
 */
export function diffLocalEnvWithManifest(args: {
  scanned: readonly LocalScannedEnvVar[]
  manifest: CloudEnvironmentManifest | null
  workosUserId: string | null
  projectKey: string
}): DiffedEnvVar[] {
  const savedByKey = new Map<string, CloudEnvironmentVarMetadata>()
  if (args.manifest) {
    for (const v of args.manifest.vars) {
      savedByKey.set(`${v.targetFile}\u0000${v.varName}`, v)
    }
  }

  return args.scanned.map((scanned) => {
    const saved = savedByKey.get(`${scanned.targetFile}\u0000${scanned.varName}`) ?? null
    if (!saved) {
      return {
        scanned,
        saved: null,
        isNew: true,
        shapeChanged: false,
        valueChanged: true,
        needsClassification: true,
      }
    }

    const shapeChanged = saved.shape !== scanned.shape
    let valueChanged = false
    if (saved.placement !== 'omit') {
      if (!saved.hasValue || !saved.valueDigest || !args.workosUserId) {
        valueChanged = true
      } else {
        const localDigest = computeLocalEnvValueDigest({
          workosUserId: args.workosUserId,
          projectKey: args.projectKey,
          targetFile: scanned.targetFile,
          varName: scanned.varName,
          value: scanned.value,
        })
        valueChanged = localDigest !== saved.valueDigest
      }
    }

    return {
      scanned,
      saved,
      isNew: false,
      shapeChanged,
      valueChanged,
      needsClassification: shapeChanged,
    }
  })
}
