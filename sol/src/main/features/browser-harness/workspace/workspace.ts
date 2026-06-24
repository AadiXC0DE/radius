import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { writeUtf8File } from '../../../lib/encoding/safe-utf8.ts'
import {
  getDefaultSkillPaths,
  getSkill,
  onSkillsChanged,
  stripSkillFrontmatter,
} from '../../../lib/skills/skills-service.ts'

import { BROWSER_HARNESS_EXTENSION_ID } from './browser-harness-ids.ts'

const BROWSER_HARNESS_SYSTEM_SKILL_ID = 'sol-browser-harness'
const BROWSER_HARNESS_SITE_SKILLS = [
  {
    skillId: 'figma',
    label: 'figma.com',
    summary: 'Use for Figma design files, Dev Mode, SVG/code extraction, and design-to-code workflows.',
    matches: (url: URL) => isFigmaHost(url.hostname),
    intentPatterns: [
      /\bfigma(?:\.com)?\b/i,
      /\bdesign[- ]to[- ]code\b/i,
      /\bdesign tokens?\b/i,
      /\bdev mode\b/i,
    ],
  },
  {
    skillId: 'github',
    label: 'github.com',
    summary: 'Use for GitHub repositories, pull requests, issues, Actions, releases, and repo settings.',
    matches: (url: URL) => isGitHubHost(url.hostname),
    intentPatterns: [
      /\bgithub(?:\.com)?\b/i,
      /\bgh\s+(?:pr|issue|repo|run)\b/i,
      /\bgithub actions?\b/i,
      /\bworkflow run\b/i,
      /\bpull request\b/i,
      /\bpr\s*#?\d+\b/i,
    ],
  },
  {
    skillId: 'linear',
    label: 'linear.app',
    summary: 'Use for Linear issues, teams, projects, cycles, triage, assignments, and status updates.',
    matches: (url: URL) => isLinearHost(url.hostname),
    intentPatterns: [
      /\blinear(?:\.app)?\b/i,
      /\b[A-Z][A-Z0-9]+-\d+\b/,
    ],
  },
] as const

let browserHarnessAgentPromptCache: string | null = null

onSkillsChanged(() => {
  browserHarnessAgentPromptCache = null
})

export type BrowserHarnessArtifactKind = 'helper' | 'domain' | 'interaction' | 'workflow'

export type BrowserHarnessSaveArtifactInput = {
  kind?: BrowserHarnessArtifactKind
  name?: string
  domain?: string
  content?: string
}

export type BrowserHarnessSavedArtifact = {
  kind: BrowserHarnessArtifactKind
  path: string
  attemptsPath?: string
}

export function getBrowserHarnessWorkspacesRoot(userDataPath: string): string {
  return path.join(userDataPath, 'extensions', BROWSER_HARNESS_EXTENSION_ID, 'workspaces')
}

export function getBrowserHarnessWorkspaceKey(
  context: SolAgentHostBrowserHarnessContext | undefined,
): string {
  const identity = context?.identity
  const stableParts = [
    identity?.profileId,
    identity?.projectPath,
    identity?.workspaceRootPath,
    identity?.cwdPath,
    identity?.persistenceRootPath,
    identity?.browsingSessionId,
  ].filter((part): part is string => Boolean(part?.trim()))

  const source = stableParts.length > 0
    ? stableParts.join('\n')
    : `tab:${identity?.browserTabId ?? 'default'}`
  return createHash('sha256').update(source).digest('hex').slice(0, 24)
}

export function getBrowserHarnessWorkspaceRoot(
  userDataPath: string,
  context: SolAgentHostBrowserHarnessContext | undefined,
): string {
  return path.join(getBrowserHarnessWorkspacesRoot(userDataPath), getBrowserHarnessWorkspaceKey(context))
}

export function sanitizeHarnessPathSegment(raw: string, fallback: string): string {
  const trimmed = raw.trim()
  const safe = trimmed
    .replace(/[/\\]/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
  return safe || fallback
}

function parseHarnessUrl(rawUrl: string | undefined): URL | null {
  const trimmed = rawUrl?.trim()
  if (!trimmed) return null
  try {
    return new URL(trimmed)
  } catch {
    return null
  }
}

function urlsFromHarnessContext(
  context: SolAgentHostBrowserHarnessContext | undefined,
): URL[] {
  const urls: URL[] = []
  const seen = new Set<string>()
  for (const rawUrl of [context?.browserUrl, context?.currentBrowserTab?.url]) {
    const url = parseHarnessUrl(rawUrl)
    if (!url || seen.has(url.href)) continue
    seen.add(url.href)
    urls.push(url)
  }
  return urls
}

export function domainFromHarnessContext(
  context: SolAgentHostBrowserHarnessContext | undefined,
): string | null {
  return urlsFromHarnessContext(context)[0]?.hostname.toLowerCase() ?? null
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '')
}

function isFigmaHost(hostname: string): boolean {
  const normalized = normalizeHostname(hostname)
  return normalized === 'figma.com' || normalized.endsWith('.figma.com')
}

function isLinearHost(hostname: string): boolean {
  const normalized = normalizeHostname(hostname)
  return normalized === 'linear.app' || normalized.endsWith('.linear.app')
}

function normalizeConfiguredHost(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  try {
    return normalizeHostname(new URL(candidate).hostname)
  } catch {
    const fallback = trimmed.split('/')[0]?.split(':')[0]
    return fallback ? normalizeHostname(fallback) : null
  }
}

function configuredGitHubEnterpriseHosts(): string[] {
  return (process.env.BROWSER_HARNESS_GITHUB_ENTERPRISE_HOSTS ?? '')
    .split(/[,\s]+/)
    .map((host) => normalizeConfiguredHost(host))
    .filter((host): host is string => Boolean(host))
}

function getGitHubCliHostsPath(): string {
  const override = process.env.BROWSER_HARNESS_GH_HOSTS_PATH?.trim()
  if (override) return override

  const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(homedir(), '.config')
  return path.join(configHome, 'gh', 'hosts.yml')
}

function parseGitHubCliHosts(content: string): string[] {
  const hosts: string[] = []
  for (const line of content.split(/\r?\n/)) {
    const match = /^([a-zA-Z0-9.-]+):\s*$/.exec(line)
    const host = match ? normalizeConfiguredHost(match[1]) : null
    if (host) hosts.push(host)
  }
  return hosts
}

async function loadKnownGitHubEnterpriseHosts(): Promise<Set<string>> {
  const hostsPath = getGitHubCliHostsPath()
  const hosts = new Set(configuredGitHubEnterpriseHosts())
  try {
    for (const host of parseGitHubCliHosts(await readFile(hostsPath, 'utf8'))) {
      hosts.add(host)
    }
  } catch {
    // The GitHub CLI is optional; absence just means no Enterprise allowlist.
  }
  hosts.delete('github.com')
  return hosts
}

async function isGitHubHost(hostname: string): Promise<boolean> {
  const normalized = normalizeHostname(hostname)
  if (normalized === 'github.com' || normalized.endsWith('.github.com')) return true

  const enterpriseHosts = await loadKnownGitHubEnterpriseHosts()
  return enterpriseHosts.has(normalized)
}

type BundledSiteSkill = {
  content: string
  path: string
  referencePaths: string[]
}

async function readBundledSkillReferencePaths(skillDir: string): Promise<string[]> {
  const referencesDir = path.join(skillDir, 'references')
  try {
    const entries = await readdir(referencesDir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => path.join(referencesDir, entry.name))
      .sort()
  } catch {
    return []
  }
}

async function readBundledSiteSkill(skillId: string): Promise<BundledSiteSkill | null> {
  const skillPath = getDefaultSkillPaths().find((candidate) => path.basename(path.dirname(candidate)) === skillId)
  if (!skillPath) return null

  const content = await readIfExists(skillPath)
  if (!content?.trim()) return null
  return {
    content,
    path: skillPath,
    referencePaths: await readBundledSkillReferencePaths(path.dirname(skillPath)),
  }
}

function formatBundledSiteSkillPrompt(skill: BundledSiteSkill): string {
  const parts = [
    stripSkillFrontmatter(skill.content).trim(),
    '',
    `Source skill path: ${skill.path}`,
  ]
  if (skill.referencePaths.length > 0) {
    parts.push(
      'Reference files available next to this skill:',
      ...skill.referencePaths.map((referencePath) => `- ${referencePath}`),
    )
  }
  return parts.join('\n')
}

function formatSiteSkillOptions(): string {
  return [
    '## Browser Harness Site Skill Options',
    '',
    'These bundled browser site skills are always available as resolver options under Browser Harness, even when the active tab is elsewhere. The full site skill is injected below when the current browser context or user request matches.',
    '',
    ...BROWSER_HARNESS_SITE_SKILLS.map((rule) => `- ${rule.skillId} (${rule.label}): ${rule.summary}`),
  ].join('\n')
}

async function loadResolvedSiteSkillPrompts(
  context: SolAgentHostBrowserHarnessContext | undefined,
  userIntentText?: string,
): Promise<string[]> {
  const urls = urlsFromHarnessContext(context)
  const intentText = userIntentText?.trim() ?? ''
  if (urls.length === 0 && intentText.length === 0) return []

  const parts: string[] = []
  for (const rule of BROWSER_HARNESS_SITE_SKILLS) {
    let matched = false
    for (const url of urls) {
      if (await rule.matches(url)) {
        matched = true
        break
      }
    }
    if (!matched && intentText.length > 0) {
      matched = rule.intentPatterns.some((pattern) => pattern.test(intentText))
    }
    if (!matched) continue
    const skill = await readBundledSiteSkill(rule.skillId)
    if (!skill) continue
    parts.push('', `## Browser Harness Site Skill: ${rule.label}`, formatBundledSiteSkillPrompt(skill))
  }
  return parts
}

function ensureExtension(value: string, extension: string): string {
  return value.endsWith(extension) ? value : `${value}${extension}`
}

function assertSafeHarnessSegment(value: string | undefined, fieldName: string): void {
  if (value === undefined) return
  const trimmed = value.trim()
  if (
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw new Error(`Refusing browser harness artifact ${fieldName} with path traversal.`)
  }
}

function resolveArtifactPath(
  workspaceRoot: string,
  input: BrowserHarnessSaveArtifactInput,
  context: SolAgentHostBrowserHarnessContext | undefined,
): { kind: BrowserHarnessArtifactKind; filePath: string; attemptsPath?: string } {
  const kind = input.kind ?? 'domain'
  if (kind === 'helper') {
    assertSafeHarnessSegment(input.name, 'name')
    const name = ensureExtension(
      sanitizeHarnessPathSegment(input.name ?? 'helper', 'helper'),
      '.mjs',
    )
    return { kind, filePath: path.join(workspaceRoot, 'helpers', name) }
  }

  if (kind === 'interaction') {
    assertSafeHarnessSegment(input.name, 'name')
    const name = ensureExtension(
      sanitizeHarnessPathSegment(input.name ?? 'interaction', 'interaction'),
      '.md',
    )
    return { kind, filePath: path.join(workspaceRoot, 'interaction-skills', name) }
  }

  if (kind === 'workflow') {
    assertSafeHarnessSegment(input.name, 'name')
    const name = sanitizeHarnessPathSegment(input.name ?? 'browser-workflow', 'browser-workflow')
    const workflowRoot = path.join(workspaceRoot, 'workflow-skills', name)
    return {
      kind,
      filePath: path.join(workflowRoot, 'SKILL.md'),
      attemptsPath: path.join(workflowRoot, 'ATTEMPTS.md'),
    }
  }

  assertSafeHarnessSegment(input.domain, 'domain')
  const domain = sanitizeHarnessPathSegment(
    input.domain ?? domainFromHarnessContext(context) ?? 'current-site',
    'current-site',
  )
  return { kind: 'domain', filePath: path.join(workspaceRoot, 'domain-skills', domain, 'SKILL.md') }
}

export async function saveBrowserHarnessArtifact(
  workspaceRoot: string,
  input: BrowserHarnessSaveArtifactInput,
  context: SolAgentHostBrowserHarnessContext | undefined,
): Promise<BrowserHarnessSavedArtifact> {
  const content = input.content
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new Error('browser_save_skill requires non-empty content.')
  }

  const { kind, filePath, attemptsPath } = resolveArtifactPath(workspaceRoot, input, context)
  const relative = path.relative(workspaceRoot, filePath)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Refusing to write browser harness artifact outside the harness workspace.')
  }
  if (attemptsPath) {
    const attemptsRelative = path.relative(workspaceRoot, attemptsPath)
    if (attemptsRelative.startsWith('..') || path.isAbsolute(attemptsRelative)) {
      throw new Error('Refusing to write browser harness attempts outside the harness workspace.')
    }
  }

  await mkdir(path.dirname(filePath), { recursive: true })
  await writeUtf8File(filePath, content)
  if (attemptsPath) {
    const existingAttempts = await readIfExists(attemptsPath)
    if (!existingAttempts?.trim()) {
      await writeUtf8File(attemptsPath, [
        '# Attempts',
        '',
        'Append observations after each workflow run. Include prompt, URL/title, browser tool-call count, JS snippets attempted, screenshots/DOM use, saved helpers, failures, tests, `is this done?`, and the next hypothesis.',
        '',
      ].join('\n'))
    }
  }
  return {
    kind,
    path: filePath,
    ...(attemptsPath ? { attemptsPath } : {}),
  }
}

async function readIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return null
  }
}

async function loadBrowserHarnessAgentPrompt(): Promise<string> {
  if (browserHarnessAgentPromptCache) return browserHarnessAgentPromptCache

  const skill = await getSkill(BROWSER_HARNESS_SYSTEM_SKILL_ID)
  if (skill.success && skill.content?.trim()) {
    browserHarnessAgentPromptCache = stripSkillFrontmatter(skill.content).trim()
    return browserHarnessAgentPromptCache
  }

  throw new Error(
    `Browser harness system skill not found: ${BROWSER_HARNESS_SYSTEM_SKILL_ID}`,
  )
}

async function readInteractionSkills(workspaceRoot: string, limit: number): Promise<Array<{ name: string; content: string }>> {
  const dir = path.join(workspaceRoot, 'interaction-skills')
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort()
      .slice(0, limit)

    const skills: Array<{ name: string; content: string }> = []
    for (const file of files) {
      const content = await readIfExists(path.join(dir, file))
      if (content?.trim()) skills.push({ name: file, content })
    }
    return skills
  } catch {
    return []
  }
}

async function readWorkflowSkills(workspaceRoot: string, limit: number): Promise<Array<{ name: string; content: string }>> {
  const dir = path.join(workspaceRoot, 'workflow-skills')
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    const folders = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .slice(0, limit)

    const skills: Array<{ name: string; content: string }> = []
    for (const folder of folders) {
      const content = await readIfExists(path.join(dir, folder, 'SKILL.md'))
      if (content?.trim()) skills.push({ name: folder, content })
    }
    return skills
  } catch {
    return []
  }
}

export async function buildBrowserHarnessSkillHint(
  workspaceRoot: string,
  context: SolAgentHostBrowserHarnessContext | undefined,
  userIntentText?: string,
): Promise<string> {
  const parts = [await loadBrowserHarnessAgentPrompt()]

  parts.push('', formatSiteSkillOptions())

  parts.push(...(await loadResolvedSiteSkillPrompts(context, userIntentText)))

  const domain = domainFromHarnessContext(context)
  if (domain) {
    const domainSkillPath = path.join(
      workspaceRoot,
      'domain-skills',
      sanitizeHarnessPathSegment(domain, 'current-site'),
      'SKILL.md',
    )
    const domainSkill = await readIfExists(domainSkillPath)
    if (domainSkill?.trim()) {
      parts.push('', `## Browser Harness Domain Skill: ${domain}`, domainSkill.trim())
    }
  }

  const interactionSkills = await readInteractionSkills(workspaceRoot, 2)
  for (const skill of interactionSkills) {
    parts.push('', `## Browser Harness Interaction Skill: ${skill.name}`, skill.content.trim())
  }

  const workflowSkills = await readWorkflowSkills(workspaceRoot, 2)
  for (const skill of workflowSkills) {
    parts.push('', `## Browser Harness Workflow Skill: ${skill.name}`, skill.content.trim())
  }

  return parts.join('\n')
}

export async function loadBrowserHarnessHelperModules(workspaceRoot: string): Promise<Record<string, unknown>> {
  const helpersDir = path.join(workspaceRoot, 'helpers')
  try {
    const entries = await readdir(helpersDir, { withFileTypes: true })
    const helpers: Record<string, unknown> = {}
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue
      const filePath = path.join(helpersDir, entry.name)
      const info = await stat(filePath)
      const moduleUrl = pathToFileURL(filePath)
      moduleUrl.searchParams.set('mtime', String(info.mtimeMs))
      const imported = await import(moduleUrl.href)
      helpers[path.basename(entry.name, '.mjs')] = imported
    }
    return helpers
  } catch {
    return {}
  }
}
