import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PiMessage } from '../types.ts'

export const PLAN_MODE_CONTEXT_CUSTOM_TYPE = 'inspector-plan-mode-context'
export const BROWSER_HARNESS_CONTEXT_CUSTOM_TYPE = 'inspector-browser-harness-context'

const AGENT_SYSTEM_PROMPT_MARKDOWN = 'agent-system-prompt.md'
const PLAN_MODE_SECTION = 'plan-mode-context-message'
const BROWSER_HARNESS_SECTION = 'browser-harness-context-message'
const AGENT_BEHAVIOR_SECTION = 'agent-behavior-context-message'
const COMMIT_ATTRIBUTION_SECTION = 'commit-attribution-context-message'
const SIDE_MODE_SECTION = 'side-mode-context-message'

interface AgentSystemPrompt {
  planMode: string
  browserHarness: string
  behavior: string
  commitAttribution: string
  sideMode: string
}

let agentSystemPromptCache: AgentSystemPrompt | null = null

function currentModuleDir(): string {
  if (typeof __dirname === 'string') return __dirname
  return path.dirname(fileURLToPath(import.meta.url))
}

function uniquePaths(paths: string[]): string[] {
  return Array.from(new Set(paths.map((item) => path.resolve(item))))
}

function agentSystemPromptCandidates(): string[] {
  return uniquePaths([
    path.join(currentModuleDir(), AGENT_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'out', 'pi', AGENT_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'radius', 'out', 'pi', AGENT_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'src', 'main', 'lib', 'pi', 'runtime-extension', AGENT_SYSTEM_PROMPT_MARKDOWN),
    path.join(process.cwd(), 'radius', 'src', 'main', 'lib', 'pi', 'runtime-extension', AGENT_SYSTEM_PROMPT_MARKDOWN),
  ])
}

function readAgentSystemPromptMarkdown(): string {
  const candidates = agentSystemPromptCandidates()
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, 'utf8')
    } catch {
      // Try the next source-tree or bundled location.
    }
  }
  throw new Error(`Agent system prompt markdown not found. Searched: ${candidates.join(', ')}`)
}

function extractMarkdownSection(markdown: string, sectionName: string): string {
  const startMarker = `<!-- ${sectionName} -->`
  const endMarker = `<!-- /${sectionName} -->`
  const start = markdown.indexOf(startMarker)
  const end = markdown.indexOf(endMarker, start + startMarker.length)
  if (start === -1 || end === -1) {
    throw new Error(`Agent system prompt markdown is missing section: ${sectionName}`)
  }
  return markdown.slice(start + startMarker.length, end).trim()
}

function loadAgentSystemPrompt(): AgentSystemPrompt {
  if (agentSystemPromptCache) return agentSystemPromptCache

  const markdown = readAgentSystemPromptMarkdown()
  agentSystemPromptCache = {
    planMode: extractMarkdownSection(markdown, PLAN_MODE_SECTION),
    browserHarness: extractMarkdownSection(markdown, BROWSER_HARNESS_SECTION),
    behavior: extractMarkdownSection(markdown, AGENT_BEHAVIOR_SECTION),
    commitAttribution: extractMarkdownSection(markdown, COMMIT_ATTRIBUTION_SECTION),
    sideMode: extractMarkdownSection(markdown, SIDE_MODE_SECTION),
  }
  return agentSystemPromptCache
}

export const PLAN_MODE_CONTEXT_MESSAGE = loadAgentSystemPrompt().planMode
export const BROWSER_HARNESS_CONTEXT_MESSAGE = loadAgentSystemPrompt().browserHarness
export const AGENT_BEHAVIOR_INSTRUCTIONS = loadAgentSystemPrompt().behavior
export const COMMIT_ATTRIBUTION_INSTRUCTIONS = loadAgentSystemPrompt().commitAttribution
export const SIDE_MODE_CONTEXT_MESSAGE = loadAgentSystemPrompt().sideMode

export function isPlanModeContextMessage(message: PiMessage | null | undefined): boolean {
  if (!message || typeof message !== 'object') return false
  if (message.customType === PLAN_MODE_CONTEXT_CUSTOM_TYPE) return true
  if (message.role !== 'user') return false

  const content = message.content
  if (typeof content === 'string') return content.includes('[PLAN MODE ACTIVE]')
  if (!Array.isArray(content)) return false
  return content.some((part) => {
    if (!part || typeof part !== 'object') return false
    const record = part as { type?: unknown; text?: unknown }
    return record.type === 'text' && typeof record.text === 'string' && record.text.includes('[PLAN MODE ACTIVE]')
  })
}
