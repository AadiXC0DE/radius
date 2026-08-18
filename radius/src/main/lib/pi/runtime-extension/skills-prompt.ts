import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PiPromptSkill } from './types.ts'

const SKILLS_SYSTEM_PROMPT_MARKDOWN = 'skills-system-prompt.md'
const ABSOLUTE_PATHS_SECTION = 'skills-how-to-use-with-absolute-paths'
const ALIASES_SECTION = 'skills-how-to-use-with-aliases'
const STOCK_SKILLS_MARKER = 'The following skills provide specialized instructions for specific tasks.'
const STOCK_SKILLS_END = '</available_skills>'
const CURRENT_DATE_MARKER = '\nCurrent date:'

interface PromptSkill {
  name: string
  description: string
  filePath: string
}

interface SkillRoot {
  alias: string
  root: string
}

interface SkillsResolverPrompt {
  absolutePaths: string
  aliases: string
}

let skillsResolverPromptCache: SkillsResolverPrompt | null = null

function currentModuleDir(): string {
  if (typeof __dirname === 'string') return __dirname
  return path.dirname(fileURLToPath(import.meta.url))
}

function uniquePaths(paths: string[]): string[] {
  return Array.from(new Set(paths.map((item) => path.resolve(item))))
}

function skillsSystemPromptCandidates(): string[] {
  return uniquePaths([
    path.join(currentModuleDir(), SKILLS_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'out', 'pi', SKILLS_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'radius', 'out', 'pi', SKILLS_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'src', 'main', 'lib', 'pi', 'runtime-extension', SKILLS_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'radius', 'src', 'main', 'lib', 'pi', 'runtime-extension', SKILLS_SYSTEM_PROMPT_MARKDOWN),
  ])
}

function readSkillsSystemPromptMarkdown(): string {
  const candidates = skillsSystemPromptCandidates()
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, 'utf8')
    } catch {
      // Try the next source-tree or bundled location.
    }
  }
  throw new Error(`Skills system prompt markdown not found. Searched: ${candidates.join(', ')}`)
}

function extractMarkdownSection(markdown: string, sectionName: string): string {
  const startMarker = `<!-- ${sectionName} -->`
  const endMarker = `<!-- /${sectionName} -->`
  const start = markdown.indexOf(startMarker)
  const end = markdown.indexOf(endMarker, start + startMarker.length)
  if (start === -1 || end === -1) {
    throw new Error(`Skills system prompt markdown is missing section: ${sectionName}`)
  }
  return markdown.slice(start + startMarker.length, end).trim()
}

function loadSkillsResolverPrompt(): SkillsResolverPrompt {
  if (skillsResolverPromptCache) return skillsResolverPromptCache

  const markdown = readSkillsSystemPromptMarkdown()
  skillsResolverPromptCache = {
    absolutePaths: extractMarkdownSection(markdown, ABSOLUTE_PATHS_SECTION),
    aliases: extractMarkdownSection(markdown, ALIASES_SECTION),
  }
  return skillsResolverPromptCache
}

function normalizeSkillText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function skillFilePath(skill: PiPromptSkill): string {
  return path.resolve(skill.filePath)
}

function skillRootFor(filePath: string): string {
  const skillDir = path.basename(filePath) === 'SKILL.md'
    ? path.dirname(filePath)
    : filePath
  return path.dirname(skillDir)
}

function toPromptPath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function visibleSkills(skills: readonly PiPromptSkill[] | undefined): PromptSkill[] {
  return (skills ?? [])
    .filter((skill) => !skill.disableModelInvocation)
    .map((skill) => ({
      name: normalizeSkillText(skill.name),
      description: normalizeSkillText(skill.description),
      filePath: skillFilePath(skill),
    }))
    .filter((skill) => skill.name && skill.filePath)
}

function buildSkillRoots(skills: readonly PromptSkill[]): SkillRoot[] {
  const roots: SkillRoot[] = []
  const seen = new Set<string>()
  for (const skill of skills) {
    const root = skillRootFor(skill.filePath)
    if (seen.has(root)) continue
    const alias = `r${roots.length}`
    seen.add(root)
    roots.push({ alias, root })
  }
  return roots
}

function findSkillRoot(filePath: string, roots: readonly SkillRoot[]): SkillRoot {
  const fallback = roots[0]
  if (!fallback) throw new Error('No skill roots are available.')

  let best = fallback
  for (const root of roots) {
    const relative = path.relative(root.root, filePath)
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      if (!best || root.root.length > best.root.length) best = root
    }
  }
  return best
}

function formatSkillEntry(skill: PromptSkill, filePath: string): string {
  const description = skill.description || 'No description provided.'
  return `- ${skill.name}: ${description}\n  (file: ${filePath})`
}

function formatAbsoluteSkillsPrompt(skills: readonly PromptSkill[]): string {
  const resolverPrompt = loadSkillsResolverPrompt()
  return [
    '### Available skills',
    skills.map((skill) => formatSkillEntry(skill, toPromptPath(skill.filePath))).join('\n'),
    '### How to use skills',
    resolverPrompt.absolutePaths,
  ].join('\n')
}

function formatAliasedSkillsPrompt(skills: readonly PromptSkill[], roots: readonly SkillRoot[]): string {
  const resolverPrompt = loadSkillsResolverPrompt()
  return [
    '### Skill roots',
    roots.map((root) => `- \`${root.alias}\` = \`${toPromptPath(root.root)}\``).join('\n'),
    '### Available skills',
    skills.map((skill) => {
      const root = findSkillRoot(skill.filePath, roots)
      const relative = toPromptPath(path.relative(root.root, skill.filePath))
      return formatSkillEntry(skill, `${root.alias}/${relative}`)
    }).join('\n'),
    '### How to use skills',
    resolverPrompt.aliases,
  ].join('\n')
}

export function formatSkillsForRadiusPrompt(skills: readonly PiPromptSkill[] | undefined): string | undefined {
  const listed = visibleSkills(skills)
  if (listed.length === 0) return undefined

  const absolute = formatAbsoluteSkillsPrompt(listed)
  const roots = buildSkillRoots(listed)
  const aliased = formatAliasedSkillsPrompt(listed, roots)
  return aliased.length < absolute.length ? aliased : absolute
}

function replaceStockSkillsPrompt(systemPrompt: string, replacement: string): string | undefined {
  const start = systemPrompt.indexOf(STOCK_SKILLS_MARKER)
  if (start === -1) return undefined

  const end = systemPrompt.indexOf(STOCK_SKILLS_END, start)
  if (end === -1) return undefined

  const prefix = systemPrompt.slice(0, start).trimEnd()
  const suffix = systemPrompt.slice(end + STOCK_SKILLS_END.length).trimStart()
  return [prefix, replacement, suffix].filter(Boolean).join('\n\n')
}

function insertSkillsPrompt(systemPrompt: string, replacement: string): string {
  const currentDateIndex = systemPrompt.indexOf(CURRENT_DATE_MARKER)
  if (currentDateIndex === -1) {
    return [systemPrompt.trimEnd(), replacement].filter(Boolean).join('\n\n')
  }

  const prefix = systemPrompt.slice(0, currentDateIndex).trimEnd()
  const suffix = systemPrompt.slice(currentDateIndex)
  return [prefix, replacement].filter(Boolean).join('\n\n') + suffix
}

export function rewritePiSkillsSystemPrompt(
  systemPrompt: string,
  skills: readonly PiPromptSkill[] | undefined,
): string | undefined {
  const replacement = formatSkillsForRadiusPrompt(skills)
  if (!replacement) return undefined

  return replaceStockSkillsPrompt(systemPrompt, replacement) ?? insertSkillsPrompt(systemPrompt, replacement)
}
