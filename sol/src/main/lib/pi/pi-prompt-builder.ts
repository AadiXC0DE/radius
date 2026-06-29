import { promises as fs } from 'node:fs'
import path from 'node:path'

import type {
  BrowserChatPageAttachmentSnapshot,
  BrowserPageAttachmentDescriptor,
  BrowserShellSurfaceMode,
  ChatMessage,
  BrowserTabContext,
  ChatAttachment,
  MentionContextDescriptor,
  ResolvedAttachmentContent,
} from '@inspector/contracts'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'
import { type PreparedImageAttachment } from '../../../shared/chat/image-helpers.ts'
import {
  normalizeChatAttachmentForProvider,
  sourceTextPartForNormalizedImage,
} from '../chat/image-normalization.ts'
import {
  buildAttachedFilesPromptBlock,
  prepareFileAttachmentsForAgent,
} from '../chat/file-attachment-processing.ts'
import {
  classifyChatAttachmentKind,
  isImageAttachmentKind,
} from '../../../shared/chat/attachment-kinds.ts'
import { getSkill } from '../skills/skills-service.ts'
import { getTokenizerRegistry } from '../content-fetch/tokenizer.ts'
import { solMemoryRoot } from '../memory/memory-config.ts'
import { buildMemoryDeveloperInstructions } from '../memory/memory-prompts.ts'
import { parseProjectGitDiffPageUrl } from '../../../shared/internal-pages/urls.ts'

const MAX_MENTION_LINES = 120
const MAX_MENTION_CHARS = 8000
const MAX_TAB_CONTEXT_TOKENS = 4000
const MAX_TAB_CONTEXT_CHARS_HARD = 64_000
const MAX_ATTACHED_CHAT_PAGE_CONTEXT_TOKENS = 3000
const MAX_DIFF_TAB_PROMPT_URL_CHARS = 150

export interface PiPromptTextPart {
  type: 'text'
  text: string
}

export interface PiPromptFilePart {
  type: 'file'
  mime: string
  filename: string
  url: string
}

export type PiPromptPart = PiPromptTextPart | PiPromptFilePart

export type { PreparedImageAttachment }

export interface PreparedPiPrompt {
  currentUserText: string
  parts: PiPromptPart[]
  /**
   * Validated image attachments for the current user turn, in the order the
   * renderer supplied them. Mirrors the file parts present in `parts` so
   * the Pi harness can build its per-protocol image payload.
   */
  images: PreparedImageAttachment[]
  system: string
  /**
   * Memory-summary developer instructions, kept separate from `system` so they
   * travel to the Pi runtime extension (via runtime options) and get injected
   * once per conversation instead of being repeated in every turn's prompt.
   * Undefined when no memory summary is available.
   */
  memoryContext?: string
  ignoredImageAttachmentCount: number
  ignoredFileAttachmentCount: number
}

function textFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  return parts
    .filter(
      (part): part is { type: 'text'; text: string } =>
        Boolean(part) &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string',
    )
    .map((part) => part.text)
    .join('\n')
}

export function extractCurrentUserText(request: BrowserShellChatStartRequest): string {
  const messages = request.request.messages ?? []
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'user') continue
    const text = textFromParts(message.parts).trim()
    if (text) return text
  }
  return ''
}

function extractSystemText(request: BrowserShellChatStartRequest): string {
  const messages = request.request.messages ?? []
  return messages
    .filter((message) => message.role === 'system')
    .map((message) => textFromParts(message.parts).trim())
    .filter(Boolean)
    .join('\n\n')
}

function collectCurrentTurnAttachments(request: BrowserShellChatStartRequest): ChatAttachment[] {
  const requestWithAttachments = request.request as {
    attachments?: unknown
    imageAttachments?: unknown
  }
  const attachments = Array.isArray(requestWithAttachments.attachments)
    ? requestWithAttachments.attachments.filter((attachment): attachment is ChatAttachment =>
      Boolean(attachment) && typeof attachment === 'object' && typeof (attachment as ChatAttachment).originalName === 'string',
    )
    : []
  const imageAttachments = Array.isArray(requestWithAttachments.imageAttachments)
    ? requestWithAttachments.imageAttachments.filter((attachment): attachment is ChatAttachment =>
      Boolean(attachment) && typeof attachment === 'object' && typeof (attachment as ChatAttachment).originalName === 'string',
    )
    : []

  const seen = new Set<string>()
  const result: ChatAttachment[] = []
  for (const attachment of [...attachments, ...imageAttachments]) {
    const key = attachment.id
      ?? attachment.materializedPath
      ?? attachment.absolutePath
      ?? `${attachment.originalName}:${attachment.size ?? ''}:${attachment.createdAt ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(attachment)
  }
  return result
}

function isAgentFileAttachment(attachment: ChatAttachment): boolean {
  const kind = classifyChatAttachmentKind({
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    attachmentKind: attachment.attachmentKind,
  })
  return !isImageAttachmentKind(kind, attachment.mimeType)
}

async function currentTurnImages(attachments: readonly ChatAttachment[]): Promise<{
  images: PreparedImageAttachment[]
  parts: PiPromptFilePart[]
  sourceTextParts: string[]
  ignoredCount: number
}> {
  const images: PreparedImageAttachment[] = []
  const parts: PiPromptFilePart[] = []
  const sourceTextParts: string[] = []
  let ignoredCount = 0

  for (const attachment of attachments) {
    const kind = classifyChatAttachmentKind({
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      attachmentKind: attachment.attachmentKind,
    })
    if (!isImageAttachmentKind(kind, attachment.mimeType)) continue

    const normalized = await normalizeChatAttachmentForProvider(attachment)
    if (!normalized) {
      ignoredCount += 1
      continue
    }

    const sourceTextPart = sourceTextPartForNormalizedImage(normalized)
    if (sourceTextPart) sourceTextParts.push(sourceTextPart)

    if (!normalized.image) {
      ignoredCount += 1
      continue
    }

    images.push(normalized.image)
    parts.push({
      type: 'file',
      mime: normalized.image.mimeType,
      filename: normalized.fileName,
      url: normalized.image.dataUrl,
    })
  }

  return { images, parts, sourceTextParts, ignoredCount }
}

function normalizeTab(tab: BrowserTabContext | null | undefined): BrowserTabContext | undefined {
  if (!tab) return undefined
  const tabId = typeof tab.tabId === 'string' ? tab.tabId.trim() : ''
  const title = typeof tab.title === 'string' ? tab.title.trim() : ''
  const url = typeof tab.url === 'string' ? tab.url.trim() : ''
  if (!tabId || !url) return undefined
  return { tabId, title: title || url, url }
}

function dedupeTabs(tabs: BrowserTabContext[], currentTab?: BrowserTabContext): BrowserTabContext[] {
  const seen = new Set<string>()
  const result: BrowserTabContext[] = []

  if (currentTab) {
    seen.add(currentTab.tabId)
    result.push(currentTab)
  }

  for (const rawTab of tabs) {
    const tab = normalizeTab(rawTab)
    if (!tab || seen.has(tab.tabId)) continue
    seen.add(tab.tabId)
    result.push(tab)
  }

  return result
}

function truncateDiffTabPromptUrl(url: string): string {
  if (url.length <= MAX_DIFF_TAB_PROMPT_URL_CHARS) return url
  return `${url.slice(0, MAX_DIFF_TAB_PROMPT_URL_CHARS)} [truncated]`
}

function projectDiffWorktreeLabel(projectPath: string, projectLabel?: string | null): string {
  const label = projectLabel?.trim()
  if (label) return label
  return path.basename(projectPath.replace(/[\\/]+$/, '')) || projectPath
}

function shortTurnId(turnId: string): string {
  const normalized = turnId.trim()
  const shortTurnPrefix = /^(turn-[a-f0-9]{8})/i.exec(normalized)?.[1]
  if (shortTurnPrefix) return shortTurnPrefix
  return normalized.length > 13 ? `${normalized.slice(0, 13)}…` : normalized
}

function formatDiffTabMetadata(url: string): string | null {
  const diffPage = parseProjectGitDiffPageUrl(url)
  if (!diffPage) return null

  const fields = [
    `worktree=${projectDiffWorktreeLabel(diffPage.projectPath, diffPage.projectLabel)}`,
  ]
  if (diffPage.turnId) {
    fields.push('mode=last turn')
    fields.push(`turn=${shortTurnId(diffPage.turnId)}`)
  } else {
    const mode = diffPage.mode ?? 'branch'
    fields.push(`mode=${mode}`)
    if (mode === 'branch' && diffPage.baseBranch) fields.push(`branch=${diffPage.baseBranch}`)
  }
  return fields.join(', ')
}

function formatTabLine(tab: BrowserTabContext): string {
  const diffMetadata = formatDiffTabMetadata(tab.url)
  if (diffMetadata) {
    return `- Diffs: ${diffMetadata} (${truncateDiffTabPromptUrl(tab.url)}) [tabId: ${tab.tabId}]`
  }
  return `- ${tab.title} (${tab.url}) [tabId: ${tab.tabId}]`
}

function isPromptEligibleBrowserTab(tab: BrowserTabContext | undefined): tab is BrowserTabContext {
  if (!tab) return false
  const url = tab.url.trim()
  if (!url) return false
  // Sol pages (chat, terminal, diffs, etc.) are visible browser surfaces too;
  // include them when they are attached/visible. Still ignore empty or
  // browser-shell implementation URLs that do not represent a user-facing page.
  if (/^browser-shell:\/\//i.test(url)) return false
  if (/^(about:(blank|newtab)|data:|chrome:|devtools:)/i.test(url)) return false
  if (/^sol:\/\/newtab(?:[/?#]|$)/i.test(url)) return false
  return true
}

function requestOpenBrowserTabs(request: BrowserShellChatStartRequest): BrowserTabContext[] | undefined {
  const chatRequest = request.request
  return chatRequest.openBrowserTabs?.length
    ? chatRequest.openBrowserTabs
    : request.context.openBrowserTabs
}

function requestVisibleBrowserTabs(request: BrowserShellChatStartRequest): BrowserTabContext[] | undefined {
  const chatRequest = request.request
  return chatRequest.visibleBrowserTabs?.length
    ? chatRequest.visibleBrowserTabs
    : request.context.visibleBrowserTabs
}

function requestSurfaceMode(request: BrowserShellChatStartRequest): BrowserShellSurfaceMode | undefined {
  return request.request.surfaceMode ?? request.context.surfaceMode
}

function browserContextIntro(surfaceMode: BrowserShellSurfaceMode | undefined): string {
  switch (surfaceMode) {
    case 'side':
      return 'You are working inside Sol sidechat, a lightweight chat surface attached to the current browser view.'
    case 'btw':
      return 'You are working inside Sol BTW mode, a lightweight chat surface attached to the current browser view.'
    case 'chat-page':
      return 'You are working inside a full Sol chat page. Browser context comes from attached pages and the current browser view.'
    case 'newtab':
      return 'You are working inside Sol newtab chat. Browser context comes from attached pages and the current browser view.'
    default:
      return 'You are working inside Sol, an AI chat sidebar attached to the current browser view.'
  }
}

function buildSurfaceModeContext(request: BrowserShellChatStartRequest): string | undefined {
  const surfaceMode = requestSurfaceMode(request)
  if (surfaceMode !== 'side' && surfaceMode !== 'btw') return undefined

  const label = surfaceMode === 'btw' ? 'BTW Mode' : 'Side Mode'
  const surfaceName = surfaceMode === 'btw' ? 'BTW mode' : 'sidechat'
  return [
    `[${label}]`,
    `This turn was sent from Sol ${surfaceName}, a lightweight surface anchored to the current browser view.`,
    'Treat attached pages as the primary referent for phrases like "this page", "attached page", "what is this", and "here".',
    'Do not choose another open tab as the answer target unless the user explicitly names or mentions it.',
    'If an attached page is internal to Sol or cannot be inspected, say that clearly when no [Tab Context] content is available for it.',
  ].join('\n')
}

function requestAttachedPages(request: BrowserShellChatStartRequest): BrowserPageAttachmentDescriptor[] {
  const pages = request.request.attachedPages?.length
    ? request.request.attachedPages
    : request.context.attachedPages
  if (!pages?.length) return []

  const seen = new Set<string>()
  const result: BrowserPageAttachmentDescriptor[] = []
  for (const page of pages) {
    const label = page.label?.trim() || page.url?.trim()
    if (!label) continue
    const id = page.id?.trim() || page.tabId?.trim() || page.url?.trim() || label
    const url = page.url?.trim()
    const key = `${id}:${url ?? ''}:${label}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({
      id,
      label,
      ...(page.path?.trim() ? { path: page.path.trim() } : {}),
      ...(url ? { url } : {}),
      ...(page.favicon?.trim() ? { favicon: page.favicon.trim() } : {}),
      ...(page.tabId?.trim() ? { tabId: page.tabId.trim() } : {}),
      ...(page.source ? { source: page.source } : {}),
    })
  }
  return result
}

function inspectabilityForAttachedPage(page: BrowserPageAttachmentDescriptor): string {
  const url = page.url?.trim()
  if (!url) return 'No URL was supplied; only the visible attachment card label is available.'
  try {
    const protocol = new URL(url).protocol.toLowerCase()
    if (protocol === 'http:' || protocol === 'https:') {
      return 'Inspectable web page; extracted content appears in [Tab Context] when available.'
    }
    if (protocol === 'sol:') {
      try {
        const parsed = new URL(url)
        if (parsed.hostname === 'chat') {
          return 'Internal Sol chat page; message transcript appears in [Attached Chat Page Messages] when available.'
        }
      } catch {
        // Fall through to the generic Sol-page copy below.
      }
      return 'Internal Sol page; visible as an attached context target but not directly extractable as web content.'
    }
    if (protocol === 'browser-shell:') {
      return 'Sol implementation page; visible as attachment metadata but not a user-facing page to extract.'
    }
    return `Protocol ${protocol || 'unknown'} is not directly extractable as web content.`
  } catch {
    return 'URL could not be parsed; only the visible attachment card label is available.'
  }
}

function formatAttachedPageLine(page: BrowserPageAttachmentDescriptor, index: number): string {
  const url = page.url?.trim()
  const tabId = page.tabId?.trim()
  const source = page.source ? ` [source: ${page.source}]` : ''
  const tab = tabId ? ` [tabId: ${tabId}]` : ''
  const target = url ? `${page.label} - ${url}` : page.label
  return `${index}. ${target}${tab}${source}\nInspectability: ${inspectabilityForAttachedPage(page)}`
}

function buildAttachedPageContext(request: BrowserShellChatStartRequest): string | undefined {
  const pages = requestAttachedPages(request)
  if (pages.length === 0) return undefined

  return [
    '[Attached Page Context]',
    'These are the user-visible page cards attached to this turn. Treat them as the primary attached context for referential phrases.',
    ...pages.map((page, index) => formatAttachedPageLine(page, index + 1)),
  ].join('\n')
}

function buildBrowserContext(request: BrowserShellChatStartRequest): string | undefined {
  const chatRequest = request.request
  const rawCurrentTab = normalizeTab(chatRequest.currentBrowserTab ?? request.context.currentBrowserTab)
    ?? (chatRequest.browserUrl ?? request.context.browserUrl
      ? {
          tabId: 'current-tab',
          title: 'Focused visible tab',
          url: chatRequest.browserUrl ?? request.context.browserUrl ?? '',
        }
      : undefined)
  const currentTab = isPromptEligibleBrowserTab(rawCurrentTab) ? rawCurrentTab : undefined
  const visibleTabs = dedupeTabs(requestVisibleBrowserTabs(request) ?? [], currentTab)
    .filter(isPromptEligibleBrowserTab)
  const focusedVisibleTab = currentTab ?? visibleTabs[0]
  const alsoVisibleTabs = focusedVisibleTab
    ? visibleTabs.filter((tab) => tab.tabId !== focusedVisibleTab.tabId)
    : visibleTabs

  const agentExecutionMode =
    chatRequest.agentExecutionMode ?? request.context.runtime.agentExecutionMode
  const surfaceMode = requestSurfaceMode(request)
  const lines: string[] = [
    '[Browser Context]',
    browserContextIntro(surfaceMode),
  ]

  if (agentExecutionMode === 'no-project-browsing') {
    lines.push('No project is attached. Your working directory is a synthetic browsing workspace for this browser window profile.')
  } else {
    lines.push('The user may reference project files and browser tabs from this chat.')
  }

  if (focusedVisibleTab) {
    lines.push('Focused visible tab:')
    lines.push(formatTabLine(focusedVisibleTab))
  } else {
    lines.push('No eligible page is currently visible in this browser view.')
  }

  if (alsoVisibleTabs.length > 0) {
    lines.push(`Also visible in this browser view (${alsoVisibleTabs.length}):`)
    for (const tab of alsoVisibleTabs.slice(0, 8)) {
      lines.push(formatTabLine(tab))
    }
    if (alsoVisibleTabs.length > 8) {
      lines.push(`- ${alsoVisibleTabs.length - 8} more visible tabs not shown`)
    }
  }

  if (agentExecutionMode === 'no-project-browsing') {
    lines.push('This synthetic workspace is writable scratch space for this chat. You may create or edit files there when the user asks for code.')
    lines.push('Do not imply those files are part of the user\'s real project unless a project is attached. If code changes need to apply to an existing project, tell the user to attach that project.')
  } else {
    lines.push('Browser tabs can be referenced with @ mentions from this chat. Prefer tabs the user explicitly mentions over inferring from the tab list alone.')
  }

  return lines.join('\n')
}

function buildDevServerContext(request: BrowserShellChatStartRequest): string | undefined {
  const { devServerRunning, devServerUrl } = request.request
  if (!devServerRunning && !devServerUrl) return undefined

  const urlText = devServerUrl ? ` at ${devServerUrl}` : ''
  const statusText = devServerRunning ? 'is running' : 'may be running'
  return [
    '[Dev Server Status]',
    `A development server ${statusText}${urlText} and is managed by Inspector.`,
    'Do not start, restart, or build the app unless the user explicitly asks.',
  ].join('\n')
}

function clampTabSnippet(
  markdown: string,
  modelId: string | undefined,
): { snippet: string; truncated: boolean; tokenCount: number } {
  // Hard char ceiling first to avoid pathological inputs (5MB DOM
  // dumps, etc.) before paying the tokeniser cost.
  let working = markdown
  let truncated = false
  if (working.length > MAX_TAB_CONTEXT_CHARS_HARD) {
    working = working.slice(0, MAX_TAB_CONTEXT_CHARS_HARD)
    truncated = true
  }
  const tokenizer = getTokenizerRegistry().resolve(modelId)
  const result = tokenizer.truncate(working, MAX_TAB_CONTEXT_TOKENS)
  return {
    snippet: result.text + (result.truncated ? '\n... (truncated)' : ''),
    truncated: truncated || result.truncated,
    tokenCount: result.tokenCount,
  }
}

function requestAttachedChatPages(
  request: BrowserShellChatStartRequest,
): BrowserChatPageAttachmentSnapshot<ChatMessage>[] {
  const snapshots = request.request.attachedChatPages
  if (!Array.isArray(snapshots) || snapshots.length === 0) return []

  const seen = new Set<string>()
  const result: BrowserChatPageAttachmentSnapshot<ChatMessage>[] = []
  for (const snapshot of snapshots) {
    if (!snapshot || typeof snapshot !== 'object') continue
    const conversationId = snapshot.conversationId?.trim()
    const scopeId = snapshot.scopeId?.trim()
    if (!conversationId || !scopeId) continue
    const key = `${scopeId}:${conversationId}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(snapshot)
  }
  return result
}

function attachedChatMessageRoleLabel(role: ChatMessage['role']): string {
  if (role === 'assistant') return 'Assistant'
  if (role === 'user') return 'User'
  return 'System'
}

function formatAttachedChatPageMessages(
  snapshot: BrowserChatPageAttachmentSnapshot<ChatMessage>,
  modelId: string | undefined,
): string {
  const lines: string[] = []
  const title = snapshot.label?.trim() || snapshot.url || snapshot.conversationId
  const target = snapshot.url ? `${title} - ${snapshot.url}` : title
  const tab = snapshot.tabId ? ` [tabId: ${snapshot.tabId}]` : ''
  lines.push(`${target}${tab} [conversationId: ${snapshot.conversationId}]`)

  const messages = snapshot.messages
    .map((message, index) => {
      const text = textFromParts(message.parts).trim()
      if (!text) return ''
      return `${index + 1}. ${attachedChatMessageRoleLabel(message.role)}:\n${text}`
    })
    .filter(Boolean)

  if (messages.length === 0) {
    lines.push('(No text messages were available from this attached chat page.)')
    return lines.join('\n')
  }

  if (snapshot.truncatedFromStart || snapshot.messageCount > messages.length) {
    lines.push(`Showing the latest ${messages.length} of ${snapshot.messageCount} text messages.`)
  }

  const transcript = messages.join('\n\n')
  const tokenizer = getTokenizerRegistry().resolve(modelId)
  const result = tokenizer.truncate(transcript, MAX_ATTACHED_CHAT_PAGE_CONTEXT_TOKENS)
  lines.push('```text')
  lines.push(result.text + (result.truncated ? '\n... (truncated)' : ''))
  lines.push('```')
  return lines.join('\n')
}

function buildAttachedChatPageContext(request: BrowserShellChatStartRequest): string | undefined {
  const snapshots = requestAttachedChatPages(request)
  if (snapshots.length === 0) return undefined
  const modelId = request.request.model ?? request.context?.runtime?.model

  return [
    '[Attached Chat Page Messages]',
    'These are message transcripts from internal Sol chat pages attached to this turn. Treat them as the primary content for references to an attached chat page.',
    ...snapshots.map((snapshot, index) => {
      return `${index + 1}. ${formatAttachedChatPageMessages(snapshot, modelId)}`
    }),
  ].join('\n')
}

function buildBrowserTabsAvailableBlock(
  request: BrowserShellChatStartRequest,
): string | undefined {
  const openTabs = requestOpenBrowserTabs(request)
  if (!openTabs || openTabs.length === 0) return undefined
  const visibleTabIds = new Set<string>()
  const visibleTabUrls = new Set<string>()
  for (const rawTab of requestVisibleBrowserTabs(request) ?? []) {
    const tab = normalizeTab(rawTab)
    if (!isPromptEligibleBrowserTab(tab)) continue
    visibleTabIds.add(tab.tabId)
    visibleTabUrls.add(tab.url)
  }
  const currentTab = normalizeTab(request.request.currentBrowserTab ?? request.context.currentBrowserTab)
    ?? (request.request.browserUrl ?? request.context.browserUrl
      ? {
          tabId: 'current-tab',
          title: 'Focused visible tab',
          url: request.request.browserUrl ?? request.context.browserUrl ?? '',
        }
      : undefined)
  if (isPromptEligibleBrowserTab(currentTab)) {
    visibleTabIds.add(currentTab.tabId)
    visibleTabUrls.add(currentTab.url)
  }
  const mentionableTabs = dedupeTabs(openTabs)
    .filter(isPromptEligibleBrowserTab)
    .filter((tab) => !visibleTabIds.has(tab.tabId) && !visibleTabUrls.has(tab.url))
  if (mentionableTabs.length === 0) return undefined

  const lines: string[] = ['[Other Browser Tabs Available]']
  for (const tab of mentionableTabs.slice(0, 24)) {
    lines.push(formatTabLine(tab))
  }
  if (mentionableTabs.length > 24) {
    lines.push(`- ${mentionableTabs.length - 24} more open tabs not shown`)
  }
  lines.push(
    'These tabs are open but not visible in the current browser view. Reference them with @ mentions to pull in their contents.',
  )
  return lines.join('\n')
}

function formatResolvedTabAttachment(
  attachment: ResolvedAttachmentContent,
  index: number,
  modelId: string | undefined,
): string {
  const lines: string[] = []
  const title = attachment.title?.trim() || attachment.canonicalUrl
  const errorSuffix = attachment.error ? ` [extraction failed: ${attachment.error.code}]` : ''
  lines.push(`${index}. ${title} — ${attachment.canonicalUrl}${errorSuffix}`)
  if (attachment.error) {
    lines.push(attachment.error.message)
    return lines.join('\n')
  }
  const { snippet, truncated, tokenCount } = clampTabSnippet(attachment.contentMarkdown.trim(), modelId)
  if (!snippet) {
    lines.push('(No extractable content)')
    return lines.join('\n')
  }
  lines.push('```markdown')
  lines.push(snippet)
  lines.push('```')
  if (truncated) lines.push(`(snippet truncated to ${tokenCount} tokens)`)
  return lines.join('\n')
}

function buildTabContext(request: BrowserShellChatStartRequest): string | undefined {
  const resolved = request.request.resolvedTabAttachments ?? []
  const modelId = request.request.model ?? request.context?.runtime?.model
  const blocks: string[] = []
  if (resolved.length > 0) {
    const formatted = resolved.map((att, i) => formatResolvedTabAttachment(att, i + 1, modelId))
    blocks.push(['[Tab Context]', ...formatted].join('\n'))
  }
  const available = buildBrowserTabsAvailableBlock(request)
  if (available) blocks.push(available)
  return blocks.length > 0 ? blocks.join('\n\n') : undefined
}

function safeBuildTabContext(request: BrowserShellChatStartRequest): string | undefined {
  try {
    return buildTabContext(request)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return `[Tab Context Failed]\n${message}`
  }
}

function buildMonorepoContext(request: BrowserShellChatStartRequest): string | undefined {
  const subfolder = request.request.monorepoSubfolder?.trim()
  if (!subfolder) return undefined
  return [
    '[Monorepo Context]',
    `The user opened a parent folder and started the project in the \`${subfolder}\` subfolder.`,
    'Focus changes on this subfolder unless the user explicitly asks to modify other parts of the parent folder.',
  ].join('\n')
}

function normalizeMentionPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/')
}

function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function resolveSafeMentionPath(cwd: string, mentionPath: string): string | null {
  const normalized = normalizeMentionPath(mentionPath)
  if (!normalized) return null

  const resolvedCwd = path.resolve(cwd)
  const candidate = path.isAbsolute(normalized)
    ? path.resolve(normalized)
    : path.resolve(resolvedCwd, normalized.replace(/^\/+/, ''))

  if (!isPathInside(resolvedCwd, candidate)) return null
  return candidate
}

function extractSnippet(content: string, descriptor: MentionContextDescriptor): string {
  const lines = content.split(/\r?\n/)
  const startLine = typeof descriptor.startLine === 'number' ? descriptor.startLine : undefined
  const endLine = typeof descriptor.endLine === 'number' ? descriptor.endLine : undefined

  if (startLine && endLine) {
    const startIndex = Math.max(0, Math.min(lines.length, startLine - 1))
    const endIndex = Math.max(startIndex, Math.min(lines.length, endLine))
    return lines.slice(startIndex, endIndex).join('\n')
  }

  const snippetLines = lines.slice(0, Math.min(lines.length, MAX_MENTION_LINES))
  let snippet = snippetLines.join('\n')
  if (lines.length > MAX_MENTION_LINES) {
    snippet += '\n// ... truncated ...'
  }
  return snippet
}

function clampSnippet(snippet: string): string {
  if (snippet.length <= MAX_MENTION_CHARS) return snippet
  return `${snippet.slice(0, MAX_MENTION_CHARS)}\n// ... truncated ...`
}

function mentionLabel(descriptor: MentionContextDescriptor): string {
  const label = descriptor.label?.trim()
  if (label && label !== descriptor.path) return `${label} - ${descriptor.path}`
  return descriptor.path
}

async function buildMentionContext(
  cwd: string,
  mentionContexts: MentionContextDescriptor[] | undefined,
): Promise<string | undefined> {
  if (!mentionContexts?.length) return undefined

  const seen = new Set<string>()
  const uniqueDescriptors: MentionContextDescriptor[] = []
  for (const descriptor of mentionContexts) {
    if (!descriptor?.path?.trim()) continue
    const key = `${descriptor.path}:${descriptor.startLine ?? ''}:${descriptor.endLine ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    uniqueDescriptors.push(descriptor)
  }

  const entries = await Promise.all(uniqueDescriptors.map(async (descriptor, index) => {
    const lineRange =
      typeof descriptor.startLine === 'number' && typeof descriptor.endLine === 'number'
        ? ` (lines ${descriptor.startLine}-${descriptor.endLine})`
        : ''
    const entryLines = [
      '',
      `${index + 1}. ${mentionLabel(descriptor)}${lineRange}`,
    ]

    const safePath = resolveSafeMentionPath(cwd, descriptor.path)
    if (!safePath) {
      entryLines.push('Snippet not loaded because the mention path is outside the active workspace.')
      return entryLines
    }

    try {
      const fileContent = await fs.readFile(safePath, 'utf8')
      const snippet = clampSnippet(extractSnippet(fileContent, descriptor).trimEnd())
      if (!snippet) {
        entryLines.push('Snippet not loaded because the file is empty.')
        return entryLines
      }
      entryLines.push('```')
      entryLines.push(snippet)
      entryLines.push('```')
    } catch {
      entryLines.push('Snippet not loaded because the file could not be read.')
    }
    return entryLines
  }))

  const lines = ['[Mention Context]', ...entries.flat()]
  return lines.length > 1 ? lines.join('\n') : undefined
}

/**
 * `preparePiPrompt` only loads on-disk content for file mentions
 * — tab/group/all-tabs/web-url chips already flow through the
 * content-fetch pipeline (resolved server-side and inlined into
 * `[Tab Context]` upstream of this builder) and skill mentions go to
 * the system block via `buildSelectedSkillContext`.
 *
 * Note this is intentionally narrower than the renderer's
 * `partitionMentionContexts` predicate: that helper routes `web-url`
 * into the file bucket, but here we want it excluded so the prompt
 * builder never tries to read it from disk.
 */
function isFileMention(descriptor: MentionContextDescriptor): boolean {
  if (descriptor.path === 'skill' || descriptor.kind === 'skill') return false
  if (
    descriptor.kind === 'browser-tab' ||
    descriptor.kind === 'tab-group' ||
    descriptor.kind === 'all-tabs'
  ) {
    return false
  }
  switch (descriptor.path) {
    case 'browser-tab':
    case 'tab-group':
    case 'all-tabs':
    case 'web-url':
      return false
    default:
      return true
  }
}

function normalizeSelectedSkillId(descriptor: MentionContextDescriptor): string {
  const candidate = descriptor.commandId || descriptor.id || descriptor.label || ''
  return candidate.trim().replace(/^\/+/, '')
}

async function buildSelectedSkillContext(
  mentionContexts: MentionContextDescriptor[] | undefined,
): Promise<string | undefined> {
  const selected = (mentionContexts ?? [])
    .filter((descriptor) => descriptor.path === 'skill')
    .map(normalizeSelectedSkillId)
    .filter(Boolean)

  if (selected.length === 0) return undefined

  const unique = Array.from(new Set(selected))
  const lines: string[] = ['[Selected Skill Context]']

  for (const skillId of unique) {
    const result = await getSkill(skillId)
    lines.push('')
    lines.push(`## /${skillId}`)
    if (result.success && result.content) {
      lines.push(result.content.trimEnd())
    } else {
      lines.push(`Skill "${skillId}" could not be loaded or is disabled.`)
    }
  }

  return lines.join('\n')
}

function normalizePiSkillCommandText(text: string): string {
  const trimmed = text.trim()
  if (/^\/skill:[^\s]+$/.test(trimmed)) return `${trimmed} `
  return text
}

export async function preparePiPrompt(
  request: BrowserShellChatStartRequest,
  cwd: string,
): Promise<PreparedPiPrompt | null> {
  const currentUserText = extractCurrentUserText(request)
  if (!currentUserText) return null

  const mentionContexts = request.request.mentionContexts ?? []
  const fileMentionContexts = mentionContexts.filter(isFileMention)
  const selectedSkillContext = await buildSelectedSkillContext(mentionContexts)
  const memoryContext = buildMemoryDeveloperInstructions(solMemoryRoot())

  const contexts = [
    buildSurfaceModeContext(request),
    buildAttachedPageContext(request),
    buildAttachedChatPageContext(request),
    buildBrowserContext(request),
    buildDevServerContext(request),
    buildMonorepoContext(request),
    safeBuildTabContext(request),
    await buildMentionContext(cwd, fileMentionContexts),
  ].filter((part): part is string => Boolean(part?.trim()))

  const currentTurnAttachments = collectCurrentTurnAttachments(request)
  const currentTurnFileAttachments = currentTurnAttachments.filter(isAgentFileAttachment)
  const [fileAttachmentResult, imageResult] = await Promise.all([
    prepareFileAttachmentsForAgent(currentTurnFileAttachments),
    currentTurnImages(currentTurnAttachments),
  ])
  const attachedFilesContext = buildAttachedFilesPromptBlock(fileAttachmentResult.files)
  const promptText = [
    normalizePiSkillCommandText(currentUserText),
    ...imageResult.sourceTextParts,
    attachedFilesContext,
    ...contexts,
  ].filter((part): part is string => Boolean(part?.trim())).join('\n\n')
  const system = [extractSystemText(request), selectedSkillContext]
    .filter((part): part is string => Boolean(part?.trim()))
    .join('\n\n')

  return {
    currentUserText,
    parts: [
      ...imageResult.parts,
      { type: 'text', text: promptText },
    ],
    images: imageResult.images,
    system,
    memoryContext: memoryContext?.trim() ? memoryContext : undefined,
    ignoredImageAttachmentCount: imageResult.ignoredCount,
    ignoredFileAttachmentCount: fileAttachmentResult.ignoredCount,
  }
}

/**
 * Provider-neutral alias for the Pi prompt builder. It prepares a single
 * browser-aware turn for the hosted Pi coding-agent process.
 */
export const prepareBrowserShellTurn = preparePiPrompt

export type PreparedBrowserShellTurn = PreparedPiPrompt

/**
 * Concatenates text-typed prompt parts into the single string the Pi harness
 * expects as text input. File parts are intentionally skipped; image payloads
 * travel through the parallel `images` field.
 */
export function textPromptFromPreparedParts(
  parts: ReadonlyArray<{ type: string; text?: string }>,
): string {
  return parts
    .filter(
      (part): part is { type: 'text'; text: string } =>
        part.type === 'text' && typeof part.text === 'string',
    )
    .map((part) => part.text)
    .join('\n\n')
}
