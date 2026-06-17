import { mkdir, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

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
import {
  getDefaultSkillPaths,
  getDefaultSkillRoots,
  isBrowserHarnessSiteSkillId,
  seedBundledDefaultSkills,
} from './default-skills.ts'
import {
  parseSkillFrontmatter,
  stripSkillFrontmatter,
} from './skill-frontmatter.ts'

export {
  getDefaultSkillPaths,
  stripSkillFrontmatter,
}

type SkillsState = {
  enabled?: Record<string, boolean>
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

let skillsCache: SkillsCacheEntry | null = null
let skillHintCache: { expiresAt: number; value?: string; promise?: Promise<string> } | null = null
const bundledBrowserHarnessSiteSkillContentCache = new Map<string, Promise<string | null>>()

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
  bundledBrowserHarnessSiteSkillContentCache.clear()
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

async function loadSkillsState(): Promise<SkillsState> {
  return readJsonFile<SkillsState>(getSkillsStatePath(), { enabled: {} })
}

function getSkillSources(): SkillSource[] {
  const seen = new Set<string>()
  const sources: SkillSource[] = [
    { skillsDir: getSolSkillsDir(), kind: 'sol-user' },
    ...getDefaultSkillRoots()
      .map((skillsDir): SkillSource => ({ skillsDir, kind: 'sol-bundled', readOnly: true })),
    { skillsDir: getUserCodexSkillsDir(), kind: 'codex' },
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

  const enabled = frontmatter.system === true || state?.enabled?.[skillId] !== false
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

function getBundledBrowserHarnessSiteSkillPath(skillId: string): string | undefined {
  return getDefaultSkillPaths().find((candidate) => candidate.split(/[\\/]/).at(-2) === skillId)
}

function readBundledBrowserHarnessSiteSkillContent(skillId: string): Promise<string | null> {
  const cached = bundledBrowserHarnessSiteSkillContentCache.get(skillId)
  if (cached) return cached

  const pending = (async () => {
    const skillPath = getBundledBrowserHarnessSiteSkillPath(skillId)
    if (!skillPath) return null
    try {
      return await readFile(skillPath, 'utf8')
    } catch {
      return null
    }
  })()
  bundledBrowserHarnessSiteSkillContentCache.set(skillId, pending)
  return pending
}

function looksLikeBundledBrowserHarnessSiteSkill(read: SkillRead): boolean {
  if (read.skill.author || read.skill.version) return false
  const body = stripSkillFrontmatter(read.content)

  if (read.skill.id === 'github') {
    return /^# GitHub\b/m.test(body)
      && (
        body.includes('GH_HOST=<hostname>')
        || body.includes('Never run `gh auth token`')
        || body.includes('Pick the right channel')
      )
  }

  if (read.skill.id === 'figma') {
    return /^# Figma\b/m.test(body)
      && (
        body.includes('figmaApi')
        || body.includes('multiplayer WebSocket')
        || body.includes('logged-in browser session')
      )
  }

  return false
}

async function isBundledBrowserHarnessSiteSkillRegistryEntry(
  read: SkillRead,
  source: SkillSource,
): Promise<boolean> {
  if (!isBrowserHarnessSiteSkillId(read.skill.id)) return false
  if (source.kind === 'sol-bundled') return true
  if (source.kind !== 'sol-user') return false

  const bundledContent = await readBundledBrowserHarnessSiteSkillContent(read.skill.id)
  return (bundledContent !== null && read.content === bundledContent)
    || looksLikeBundledBrowserHarnessSiteSkill(read)
}

async function loadSkillsRegistryUncached(): Promise<SkillsRegistry> {
  const sources = getSkillSources()
  await seedBundledDefaultSkills(getSolSkillsDir())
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
        if (await isBundledBrowserHarnessSiteSkillRegistryEntry(read, source)) continue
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
