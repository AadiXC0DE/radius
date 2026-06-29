// Pi runtime extension entry. Pi loads this file via `createRequire(extensionPath)` from a
// child Node process and calls the default export with its host (`pi`). All wiring against
// `pi.registerTool`, `pi.setActiveTools`, and `pi.on(...)` lives here; everything else is
// split into focused modules under sibling folders.

import path from 'node:path'

import { BROWSER_HARNESS_TOOL_DEFINITIONS, FIGMA_BROWSER_TOOL_DEFINITIONS } from './tools/browser-tools.ts'
import { HOSTED_WEB_SEARCH_TOOL_DEFINITION } from './tools/web-search-tool.ts'
import {
  BROWSER_HARNESS_TOOL_NAMES,
  FIGMA_BROWSER_TOOL_NAMES,
  HOSTED_WEB_SEARCH_TOOL_NAMES,
  NORMAL_MODE_TOOLS,
  PLAN_MODE_TOOLS,
  isBrowserHarnessToolName,
} from './tools/tool-names.ts'
import {
  readBrowserHarnessContext,
  readRuntimeOptions,
  runtimeAddCoAuthorTrailer,
  runtimeChatMode,
  runtimeSurfaceMode,
} from './runtime-options.ts'
import { buildMemorySummaryInjection } from './memory-context.ts'
import { isSafePlanCommand } from './policies/destructive-bash.ts'
import {
  AGENT_BEHAVIOR_INSTRUCTIONS,
  BROWSER_HARNESS_CONTEXT_CUSTOM_TYPE,
  BROWSER_HARNESS_CONTEXT_MESSAGE,
  COMMIT_ATTRIBUTION_INSTRUCTIONS,
  PLAN_MODE_CONTEXT_CUSTOM_TYPE,
  PLAN_MODE_CONTEXT_MESSAGE,
  SIDE_MODE_CONTEXT_MESSAGE,
  isPlanModeContextMessage,
} from './policies/plan-mode.ts'
import { sanitizeProviderPayloadImages } from './policies/provider-images.ts'
import { serviceTierForPiSpeed } from './policies/service-tier.ts'
import { rewritePiSkillsSystemPrompt } from './skills-prompt.ts'
import type {
  BlockedToolResult,
  PiBeforeAgentStartEvent,
  PiBeforeProviderRequestEvent,
  PiContextEvent,
  PiHost,
  PiRuntimeOptions,
  PiToolCallEvent,
} from './types.ts'

function registerBrowserHarnessTools(pi: PiHost): void {
  if (typeof pi.registerTool === 'function') {
    pi.registerTool(HOSTED_WEB_SEARCH_TOOL_DEFINITION)
    for (const definition of BROWSER_HARNESS_TOOL_DEFINITIONS) {
      if (!(BROWSER_HARNESS_TOOL_NAMES as readonly string[]).includes(definition.name)) continue
      pi.registerTool(definition)
    }
    // Site-specific tools are registered here but only *activated* on a matching
    // tab; see `activeBrowserHarnessToolNames`.
    for (const definition of FIGMA_BROWSER_TOOL_DEFINITIONS) {
      pi.registerTool(definition)
    }
  }
}

// Whether the current browser context is a figma.com tab. Site-specific tools
// (figma_copy_svg) are only announced to the model when this is true so they
// stay hidden everywhere else.
function isFigmaBrowserContext(): boolean {
  const context = readBrowserHarnessContext()
  if (!context) return false
  const urls: string[] = []
  const pushUrl = (value: unknown): void => {
    if (typeof value === 'string' && value) urls.push(value)
  }
  pushUrl(context.browserUrl)
  const currentTab = context.currentBrowserTab
  if (currentTab && typeof currentTab === 'object') pushUrl((currentTab as Record<string, unknown>).url)
  const visibleTabs = context.visibleBrowserTabs
  if (Array.isArray(visibleTabs)) {
    for (const tab of visibleTabs) {
      if (tab && typeof tab === 'object') pushUrl((tab as Record<string, unknown>).url)
    }
  }
  const openTabs = context.openBrowserTabs
  if (Array.isArray(openTabs)) {
    for (const tab of openTabs) {
      if (tab && typeof tab === 'object') pushUrl((tab as Record<string, unknown>).url)
    }
  }
  return urls.some((url) => /^https?:\/\/([a-z0-9-]+\.)?figma\.com\//i.test(url))
}

// Base harness tools plus any site-specific tools whose gate currently matches.
function activeBrowserHarnessToolNames(): string[] {
  const names: string[] = [...BROWSER_HARNESS_TOOL_NAMES, ...HOSTED_WEB_SEARCH_TOOL_NAMES]
  if (isFigmaBrowserContext()) names.push(...FIGMA_BROWSER_TOOL_NAMES)
  return names
}

function browserHarnessContextMessage(): string {
  const messages = [BROWSER_HARNESS_CONTEXT_MESSAGE]
  const surfaceMode = runtimeSurfaceMode()
  if (surfaceMode === 'side' || surfaceMode === 'btw') {
    messages.push(SIDE_MODE_CONTEXT_MESSAGE)
  }
  return messages.join('\n\n')
}

function runtimePurpose(): 'chat' | 'memory-consolidation' | 'title-generation' {
  const options = readRuntimeOptions() as PiRuntimeOptions | null
  if (options?.purpose === 'memory-consolidation') return 'memory-consolidation'
  if (options?.purpose === 'title-generation') return 'title-generation'
  return 'chat'
}

function memoryRoot(): string | null {
  const options = readRuntimeOptions() as PiRuntimeOptions | null
  return typeof options?.memoryRoot === 'string' && options.memoryRoot.trim()
    ? path.resolve(options.memoryRoot)
    : null
}

async function handleBrowserHarnessToolCall(event: PiToolCallEvent): Promise<BlockedToolResult | undefined> {
  const toolName = typeof event.toolName === 'string' ? event.toolName : typeof event.name === 'string' ? event.name : ''
  if (!isBrowserHarnessToolName(toolName)) return undefined

  if (runtimeChatMode() === 'plan') {
    return {
      block: true,
      reason: 'Plan mode: browser harness tools are disabled. Switch to agent mode to operate the browser.',
    }
  }

  return undefined
}

const FILESYSTEM_PATH_KEYS = new Set([
  'path',
  'filepath',
  'cwd',
  'root',
  'dir',
  'directory',
  'paths',
  'files',
  'file',
  'filename',
  'input',
  'inputpath',
  'output',
  'outputpath',
  'source',
  'sourcepath',
  'src',
  'srcpath',
  'dest',
  'destination',
  'dst',
  'dstpath',
  'target',
  'from',
  'to',
])

function normalizeFilesystemPathKey(keyHint: string): string {
  return keyHint.replace(/[_-]/g, '').toLowerCase()
}

function isFilesystemPathKey(keyHint: string): boolean {
  const key = normalizeFilesystemPathKey(keyHint)
  return FILESYSTEM_PATH_KEYS.has(key) ||
    key.endsWith('path') ||
    key.endsWith('file') ||
    key.endsWith('dir') ||
    key.endsWith('directory')
}

function collectInputPaths(value: unknown, keyHint = ''): string[] {
  if (typeof value === 'string') {
    return isFilesystemPathKey(keyHint) && value.trim() ? [value.trim()] : []
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectInputPaths(item, keyHint))
  }
  if (!value || typeof value !== 'object') {
    return []
  }
  const paths: string[] = []
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    paths.push(...collectInputPaths(nested, key))
  }
  return paths
}

function isInsideRoot(candidate: string, root: string): boolean {
  const resolved = path.resolve(candidate)
  const relative = path.relative(root, resolved)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function handleMemoryConsolidationToolCall(event: PiToolCallEvent & { input?: unknown }): BlockedToolResult | undefined {
  if (runtimePurpose() !== 'memory-consolidation') return undefined
  const toolName = typeof event.toolName === 'string' ? event.toolName : typeof event.name === 'string' ? event.name : ''
  if (toolName === 'bash' || toolName === 'web_search' || isBrowserHarnessToolName(toolName)) {
    return {
      block: true,
      reason: 'Memory consolidation mode: shell, browser, and hosted web tools are disabled.',
    }
  }

  const root = memoryRoot()
  if (!root) return undefined
  const input = event.input && typeof event.input === 'object' ? event.input as Record<string, unknown> : {}
  for (const candidate of collectInputPaths(input)) {
    const resolved = path.isAbsolute(candidate) ? candidate : path.join(root, candidate)
    if (isInsideRoot(resolved, root)) continue
    return {
      block: true,
      reason: 'Memory consolidation mode: filesystem access is restricted to the memory workspace.',
    }
  }
  return undefined
}

function handleMemoryConsolidationCommandTool(event: PiToolCallEvent & { input?: unknown }): BlockedToolResult | undefined {
  if (runtimePurpose() !== 'memory-consolidation') return undefined
  const toolName = typeof event.toolName === 'string' ? event.toolName : typeof event.name === 'string' ? event.name : ''
  if (toolName !== 'bash' && toolName !== 'web_search' && !isBrowserHarnessToolName(toolName)) {
    return undefined
  }
  return {
    block: true,
    reason: 'Memory consolidation mode: shell, browser, and hosted web tools are disabled.',
  }
}

function inspectorRuntimeSettings(pi: PiHost): void {
  registerBrowserHarnessTools(pi)

  pi.on('before_provider_request', (rawEvent) => {
    const event = rawEvent as PiBeforeProviderRequestEvent
    const options = readRuntimeOptions() as PiRuntimeOptions | null
    if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) {
      return undefined
    }
    const sanitized = sanitizeProviderPayloadImages(event.payload)
    if (options?.selectedModel?.supportsPrioritySpeed === true) {
      const base = sanitized.changed ? (sanitized.value as Record<string, unknown>) : (event.payload as Record<string, unknown>)
      return {
        ...base,
        service_tier: serviceTierForPiSpeed(options.speed),
      }
    }
    return sanitized.changed ? sanitized.value : undefined
  })

  pi.on('context', async (rawEvent) => {
    const event = rawEvent as PiContextEvent
    if (runtimeChatMode() === 'plan') return undefined
    return {
      messages: event.messages.filter((message) => !isPlanModeContextMessage(message)),
    }
  })

  pi.on('before_agent_start', async (rawEvent) => {
    const event = (rawEvent && typeof rawEvent === 'object'
      ? rawEvent as PiBeforeAgentStartEvent
      : {}) as PiBeforeAgentStartEvent
    const systemPrompt = typeof event.systemPrompt === 'string'
      ? rewritePiSkillsSystemPrompt(event.systemPrompt, event.systemPromptOptions?.skills)
      : undefined

    if (runtimePurpose() === 'memory-consolidation') {
      pi.setActiveTools(['read', 'grep', 'find', 'ls', 'edit', 'write'])
      return systemPrompt ? { systemPrompt } : undefined
    }

    if (runtimePurpose() === 'title-generation') {
      pi.setActiveTools([])
      return systemPrompt ? { systemPrompt } : undefined
    }

    // For the interactive coding agent, append our behavior instructions
    // (preamble + progress updates) on top of the (optionally skills-rewritten)
    // base prompt. Fall back to the original prompt when the skills rewrite is a
    // no-op so the instructions are always present.
    const baseSystemPrompt = systemPrompt ?? (typeof event.systemPrompt === 'string' ? event.systemPrompt : undefined)
    const attributionInstructions = runtimeAddCoAuthorTrailer()
      ? COMMIT_ATTRIBUTION_INSTRUCTIONS
      : undefined
    const codingSystemPrompt =
      typeof baseSystemPrompt === 'string'
        ? [baseSystemPrompt.trimEnd(), AGENT_BEHAVIOR_INSTRUCTIONS, attributionInstructions]
          .filter(Boolean)
          .join('\n\n')
        : undefined

    const planModeEnabled = runtimeChatMode() === 'plan'
    pi.setActiveTools(
      planModeEnabled
        ? PLAN_MODE_TOOLS
        : NORMAL_MODE_TOOLS.concat(activeBrowserHarnessToolNames()),
    )
    if (!planModeEnabled) {
      return {
        ...(codingSystemPrompt ? { systemPrompt: codingSystemPrompt } : {}),
        message: {
          customType: BROWSER_HARNESS_CONTEXT_CUSTOM_TYPE,
          content: browserHarnessContextMessage(),
          display: false,
        },
      }
    }

    return {
      ...(codingSystemPrompt ? { systemPrompt: codingSystemPrompt } : {}),
      message: {
        customType: PLAN_MODE_CONTEXT_CUSTOM_TYPE,
        content: PLAN_MODE_CONTEXT_MESSAGE,
        display: false,
      },
    }
  })

  // Inject the memory summary once per conversation, as its own persistent
  // custom message. Pi restores it on resume and the runner aggregates this
  // handler's message alongside the browser-harness one above, so this stays
  // decoupled from per-turn context. Title/consolidation runs never carry it.
  pi.on('before_agent_start', async (_rawEvent, ctx) => {
    if (runtimePurpose() !== 'chat') return undefined
    return buildMemorySummaryInjection(ctx)
  })

  pi.on('tool_call', async (rawEvent) => {
    const event = rawEvent as PiToolCallEvent & { input?: unknown }
    const memoryConsolidationResult =
      handleMemoryConsolidationCommandTool(event) ?? handleMemoryConsolidationToolCall(event)
    if (memoryConsolidationResult) return memoryConsolidationResult

    const browserHarnessResult = await handleBrowserHarnessToolCall(event)
    if (browserHarnessResult) return browserHarnessResult

    if (runtimeChatMode() !== 'plan') return undefined
    if (event.toolName !== 'bash') return undefined

    const input = event.input && typeof event.input === 'object' ? (event.input as Record<string, unknown>) : {}
    const command = typeof input.command === 'string' ? input.command : ''
    if (isSafePlanCommand(command)) return undefined

    return {
      block: true,
      reason: 'Plan mode: command blocked because it is not read-only. Use agent mode to make changes.\nCommand: ' + command,
    }
  })
}

// Pi loads us as CommonJS via `createRequire(...).require(extensionPath)`. The bundle target
// is `format: 'cjs'` so this default-export becomes `module.exports = inspectorRuntimeSettings`.
export default inspectorRuntimeSettings
