import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type {
  BrowserShellSkillConfig,
  BrowserShellSkillSource,
  BrowserShellSkillsGetResponse,
  BrowserShellSkillsLoadResponse,
} from '@shared/skills/contracts'
import {
  solBrowserHome,
  solBrowserStatePath,
} from '../persistence/sol-browser-state.ts'

type SkillsState = {
  enabled?: Record<string, boolean>
}

type SkillFrontmatter = {
  name?: string
  description?: string
  author?: string
  version?: string
  hidden?: boolean
  system?: boolean
  toolsets?: string[]
  tools?: string[]
}

type SkillSource = {
  skillsDir: string
  kind: BrowserShellSkillSource
  readOnly?: boolean
}

type SkillRead = {
  skill: BrowserShellSkillConfig
  content: string
}

type SkillsRegistry = {
  skills: BrowserShellSkillConfig[]
  byId: Map<string, SkillRead>
}

type SkillsCacheEntry = {
  key: string
  expiresAt: number
  registry?: SkillsRegistry
  promise?: Promise<SkillsRegistry>
}

const DEFAULT_SKILLS_CACHE_TTL_MS = 10_000
const DEFAULT_SOL_SKILL_IDS = ['sol-browser-harness', 'captcha-solver', 'github', 'figma'] as const
const MODULE_DIR = dirname(fileURLToPath(import.meta.url))

let skillsCache: SkillsCacheEntry | null = null
let skillHintCache: { expiresAt: number; value?: string; promise?: Promise<string> } | null = null

type SkillsChangeListener = () => void

const skillsChangeListeners = new Set<SkillsChangeListener>()

/**
 * Subscribe to skills-registry change notifications. Fired any time a
 * mutation source (settings UI toggling skill state, future "Import
 * skills" actions) signals that consumers should refresh. The IPC layer
 * fans this out to every renderer via
 * {@link SKILLS_CHANGED_CHANNEL}; renderers can also subscribe directly
 * from other main-process modules if they need to react in-process.
 */
export function onSkillsChanged(listener: SkillsChangeListener): () => void {
  skillsChangeListeners.add(listener)
  return () => {
    skillsChangeListeners.delete(listener)
  }
}

/**
 * Notify every subscriber that the skills registry has changed. Also
 * invalidates the in-process cache so the next `loadEnabledSkills()` call
 * re-reads from disk. Safe to call when no listeners are registered.
 */
export function emitSkillsChanged(): void {
  invalidateSkillsCache()
  for (const listener of skillsChangeListeners) {
    try {
      listener()
    } catch (error) {
      console.warn('[skills-service] change listener threw', error)
    }
  }
}

export function getInspectorDir(): string {
  return process.env.BROWSER_SHELL_INSPECTOR_DIR?.trim() || join(homedir(), '.inspector')
}

export function getSkillsDir(): string {
  return join(getInspectorDir(), 'skills')
}

export function getSolSkillsDir(): string {
  return process.env.BROWSER_SHELL_SOL_SKILLS_DIR?.trim() || join(solBrowserHome(), 'skills')
}

export function getUserCodexHome(): string {
  return process.env.BROWSER_SHELL_USER_CODEX_HOME?.trim()
    || process.env.CODEX_HOME?.trim()
    || join(homedir(), '.codex')
}

export function getUserCodexSkillsDir(): string {
  return process.env.BROWSER_SHELL_CODEX_SKILLS_DIR?.trim() || join(getUserCodexHome(), 'skills')
}

export function getSkillsStatePath(): string {
  return solBrowserStatePath('skills-state.json')
}

export function invalidateSkillsCache(): void {
  skillsCache = null
  skillHintCache = null
}

function getSkillsCacheTtlMs(): number {
  const parsed = Number.parseInt(process.env.BROWSER_SHELL_SKILLS_CACHE_TTL_MS ?? '', 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_SKILLS_CACHE_TTL_MS
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as T
  } catch {
    return fallback
  }
}

function stripQuotes(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function parseFrontmatterBoolean(value: string): boolean | undefined {
  const normalized = stripQuotes(value).toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  return undefined
}

function parseFrontmatterListValue(value: string): string[] {
  const trimmed = stripQuotes(value)
  if (!trimmed) return []
  const unwrapped = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed
  return unwrapped
    .split(',')
    .map((item) => stripQuotes(item))
    .filter(Boolean)
}

export function stripSkillFrontmatter(content: string): string {
  if (!content.startsWith('---')) return content
  const end = content.indexOf('\n---', 3)
  if (end === -1) return content
  return content.slice(end + '\n---'.length).replace(/^(?:\r?\n)+/, '')
}

function parseSkillFrontmatter(content: string): SkillFrontmatter | null {
  if (!content.startsWith('---')) return null
  const end = content.indexOf('\n---', 3)
  if (end === -1) return null

  const frontmatter = content.slice(3, end).trim()
  const result: SkillFrontmatter = {}
  const lines = frontmatter.split(/\r?\n/)
  let inSkillport = false
  let listKey: 'toolsets' | 'tools' | null = null

  for (const line of lines) {
    const topLevel = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (topLevel) {
      inSkillport = false
      listKey = null
      const [, key, rawValue] = topLevel
      const value = stripQuotes(rawValue)
      if (key === 'name') result.name = value
      if (key === 'description') result.description = value
      if (key === 'author') result.author = value
      if (key === 'version') result.version = value
      if (key === 'system') result.system = parseFrontmatterBoolean(rawValue)
      if (key === 'hidden' || key === 'metadata.skillport.hidden') {
        result.hidden = parseFrontmatterBoolean(rawValue)
      }
      if (key === 'toolsets' || key === 'tools') {
        const values = parseFrontmatterListValue(rawValue)
        result[key] = values
        if (values.length === 0) listKey = key
      }
      continue
    }

    if (/^\s+skillport:\s*$/.test(line)) {
      inSkillport = true
      continue
    }

    if (listKey) {
      const nested = line.match(/^\s+-\s*(.+)$/)
      if (nested) result[listKey]?.push(stripQuotes(nested[1]))
    }

    if (inSkillport) {
      const nested = line.match(/^\s+hidden:\s*(.+)$/)
      if (nested) result.hidden = parseFrontmatterBoolean(nested[1])
    }
  }

  return result
}

async function loadSkillsState(): Promise<SkillsState> {
  return readJsonFile<SkillsState>(getSkillsStatePath(), { enabled: {} })
}

function getSkillSources(): SkillSource[] {
  const seen = new Set<string>()
  const sources: SkillSource[] = [
    { skillsDir: getSolSkillsDir(), kind: 'sol-user' },
    ...getDefaultSkillsRootCandidates()
      .filter((skillsDir) => existsSync(skillsDir))
      .map((skillsDir): SkillSource => ({ skillsDir, kind: 'sol-bundled', readOnly: true })),
    { skillsDir: getUserCodexSkillsDir(), kind: 'codex' },
    { skillsDir: getSkillsDir(), kind: 'inspector' },
  ]
  return sources.filter((source) => {
    if (seen.has(source.skillsDir)) return false
    seen.add(source.skillsDir)
    return true
  })
}

function uniquePaths(paths: string[]): string[] {
  return Array.from(new Set(paths.map((item) => resolve(item))))
}

function getDefaultSkillsRootCandidates(): string[] {
  const roots: string[] = []
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath

  if (resourcesPath?.trim()) {
    roots.push(join(resourcesPath, 'assets', 'default-skills'))
  }

  roots.push(join(process.cwd(), 'assets', 'default-skills'))
  roots.push(join(process.cwd(), 'sol', 'assets', 'default-skills'))

  let current = MODULE_DIR
  for (let i = 0; i < 8; i += 1) {
    roots.push(join(current, 'assets', 'default-skills'))
    roots.push(join(current, 'sol', 'assets', 'default-skills'))
    const parent = join(current, '..')
    const resolvedParent = resolve(parent)
    if (resolvedParent === resolve(current)) break
    current = resolvedParent
  }

  return uniquePaths(roots)
}

export function getDefaultSkillPaths(): string[] {
  const paths: string[] = []
  for (const root of getDefaultSkillsRootCandidates()) {
    for (const skillId of DEFAULT_SOL_SKILL_IDS) {
      const skillPath = join(root, skillId, 'SKILL.md')
      if (existsSync(skillPath)) paths.push(skillPath)
    }
  }
  return uniquePaths(paths)
}

async function seedBundledDefaultSkills(): Promise<void> {
  const solSkillsDir = getSolSkillsDir()
  await mkdir(solSkillsDir, { recursive: true })
  for (const sourceSkillPath of getDefaultSkillPaths()) {
    const sourceSkillDir = dirname(sourceSkillPath)
    const skillId = sourceSkillDir.split(/[\\/]/).pop()
    if (!skillId) continue

    const destinationSkillDir = join(solSkillsDir, skillId)
    const destinationSkillPath = join(destinationSkillDir, 'SKILL.md')
    if (existsSync(destinationSkillPath)) continue

    try {
      await cp(sourceSkillDir, destinationSkillDir, {
        recursive: true,
        errorOnExist: false,
        force: false,
      })
    } catch (error) {
      if (!existsSync(destinationSkillPath)) {
        console.warn(`[skills-service] failed to seed bundled Sol skill ${skillId}:`, error)
      }
    }
  }
}

function getSkillsCacheKey(sources = getSkillSources()): string {
  return [
    getSkillsStatePath(),
    ...sources.map((source) => source.skillsDir),
  ].join('\0')
}

async function readSkillFromDir(
  skillId: string,
  source: SkillSource,
  state?: SkillsState,
): Promise<SkillRead | null> {
  const skillsDir = source.skillsDir
  const skillDir = join(skillsDir, skillId)
  const skillPath = join(skillDir, 'SKILL.md')
  let content = ''
  try {
    content = await readFile(skillPath, 'utf8')
  } catch {
    return null
  }

  const frontmatter = parseSkillFrontmatter(content)
  if (!frontmatter?.name || !frontmatter.description) return null

  const enabled = state?.enabled?.[skillId] !== false
  return {
    skill: {
      id: skillId,
      name: frontmatter.name,
      description: frontmatter.description,
      enabled,
      path: skillDir,
      source: source.kind,
      readOnly: source.readOnly,
      author: frontmatter.author,
      version: frontmatter.version,
      hidden: frontmatter.hidden,
      system: frontmatter.system,
      toolsets: frontmatter.toolsets,
      tools: frontmatter.tools,
    },
    content,
  }
}

async function loadSkillsRegistryUncached(): Promise<SkillsRegistry> {
  const sources = getSkillSources()
  await seedBundledDefaultSkills()
  await Promise.all(sources
    .filter((source) => !source.readOnly)
    .map((source) => mkdir(source.skillsDir, { recursive: true })))
  const state = await loadSkillsState()
  const byId = new Map<string, SkillRead>()
  const skills: BrowserShellSkillConfig[] = []

  for (const source of sources) {
    let entries
    try {
      entries = await readdir(source.skillsDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || byId.has(entry.name)) continue
      const read = await readSkillFromDir(entry.name, source, state)
      if (read?.skill.enabled) {
        byId.set(read.skill.id, read)
        if (!read.skill.hidden && !read.skill.system) {
          skills.push(read.skill)
        }
      }
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name))
  return { skills, byId }
}

async function loadSkillsRegistry(): Promise<SkillsRegistry> {
  const key = getSkillsCacheKey()
  const now = Date.now()
  if (skillsCache?.key === key) {
    if (skillsCache.registry && skillsCache.expiresAt > now) {
      return skillsCache.registry
    }
    if (skillsCache.promise) return skillsCache.promise
  }

  const pending = loadSkillsRegistryUncached()
  const entry: SkillsCacheEntry = {
    key,
    expiresAt: now + getSkillsCacheTtlMs(),
    promise: pending,
  }
  skillsCache = entry

  try {
    const registry = await pending
    if (skillsCache === entry) {
      skillsCache = {
        key,
        expiresAt: Date.now() + getSkillsCacheTtlMs(),
        registry,
      }
    }
    return registry
  } catch (error) {
    if (skillsCache === entry) skillsCache = null
    throw error
  }
}

export async function loadEnabledSkills(): Promise<BrowserShellSkillsLoadResponse> {
  try {
    const registry = await loadSkillsRegistry()
    return { success: true, skills: registry.skills }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function getSkill(skillId: string): Promise<BrowserShellSkillsGetResponse> {
  try {
    const registry = await loadSkillsRegistry()
    const read = registry.byId.get(skillId)
    if (!read) {
      return { success: false, error: `Skill not found: ${skillId}` }
    }
    return { success: true, skill: read.skill, content: read.content }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function loadEnabledSkillPaths(): Promise<string[]> {
  const registry = await loadSkillsRegistry()
  return uniquePaths(registry.skills.map((skill) => join(skill.path, 'SKILL.md')))
}

export async function generateSkillHint(): Promise<string> {
  const now = Date.now()
  if (skillHintCache && skillHintCache.expiresAt > now) {
    if (skillHintCache.value !== undefined) return skillHintCache.value
    if (skillHintCache.promise) return skillHintCache.promise
  }

  const expiresAt = now + getSkillsCacheTtlMs()
  const promise = buildSkillHint().then((value) => {
    skillHintCache = { expiresAt, value }
    return value
  }).catch((error) => {
    skillHintCache = null
    throw error
  })
  skillHintCache = { expiresAt, promise }
  return promise
}

async function buildSkillHint(): Promise<string> {
  const loaded = await loadEnabledSkills()
  const skills = loaded.skills ?? []
  if (!loaded.success || skills.length === 0) return ''

  const entries = skills.map((skill) => [
    `- **${skill.name}**: ${skill.description}`,
    `  Path: \`${join(skill.path, 'SKILL.md')}\``,
  ].join('\n'))

  return [
    '## Available Skills',
    '',
    'You have access to the following skills that extend your capabilities:',
    '',
    entries.join('\n\n'),
    '',
    'To use a skill, read its SKILL.md file at the path shown above. The file contains detailed instructions for that skill workflow.',
  ].join('\n')
}
