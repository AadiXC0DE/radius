import type {
  BrowserTabAttachmentDescriptor,
  ChatAttachment,
  ChatQuoteAttachment,
  MentionContextDescriptor,
} from '@inspector/contracts'
import type { BrowserShellChatMode, BrowserShellPermissionMode } from '../chat/contracts.ts'
import { isBrowserShellPermissionMode } from '../chat/agent-permission-settings.ts'
import type { PiCodexIntelligenceLevel } from '../pi/codex-runtime-settings.ts'
import { parseRadiusCoreSurfaceUrl } from '../radius-core-surfaces'
import type {
  BrowserShellWorktreeOrigin,
  BrowserShellWorktreeSetupStatus,
  BrowserShellWorkspaceKind,
} from '../worktrees/contracts'

export const NEWTAB_START_CHAT_COMMAND_ORIGIN = 'radius://chat'
export const LEGACY_NEWTAB_START_CHAT_COMMAND_ORIGIN = 'radius://newtab'

function isNewtabCommandUrl(url: URL): boolean {
  const surfaceName = parseRadiusCoreSurfaceUrl(url.toString())?.surfaceName
  if (surfaceName === 'newtab' || surfaceName === 'chat') {
    return true
  }
  return url.protocol === 'radius:' &&
    (url.hostname === 'chat' || url.hostname === 'newtab')
}

/**
 * DOM events the host renderer dispatches into the mounted newtab page
 * carrying the consolidated snapshots. They survive even before the
 * typed `useContentViewPage` bridge is wired, so the page hydrates from
 * the first paint.
 *
 * `NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT` is identical across every newtab
 * webContents (skills, recent projects, default chat agent, inference
 * provider).
 * `NEWTAB_TAB_SNAPSHOT_DOM_EVENT` is scoped to a single bound tab
 * (project attachment).
 */
export const NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT = 'browser-shell:newtab-global-snapshot'
export const NEWTAB_TAB_SNAPSHOT_DOM_EVENT = 'browser-shell:newtab-tab-snapshot'
export const NEWTAB_AUTH_COMPLETED_DOM_EVENT = 'browser-shell:newtab-auth-completed'
export const NEWTAB_GLOBAL_SNAPSHOT_CHANNEL = 'newtab:global-snapshot'
export const NEWTAB_TAB_SNAPSHOT_CHANNEL = 'newtab:tab-snapshot'
export const NEWTAB_AUTH_COMPLETED_CHANNEL = 'newtab:auth-completed'

export type NewtabRecentProject = {
  path: string
  name: string
  lastOpened: number
  kind?: BrowserShellWorkspaceKind
  branch?: string | null
  workspaceId?: string
  sourceProjectPath?: string
  setupStatus?: BrowserShellWorktreeSetupStatus
  worktreeOrigin?: BrowserShellWorktreeOrigin
}

export type NewtabArchivedProject = NewtabRecentProject & {
  archivedAt: number
}

/**
 * Runtime selection the newtab card hands the chat host when it seeds
 * a conversation. Pi owns execution; the chat host re-validates these
 * plain strings before applying them.
 */
export interface NewtabStartChatRuntime {
  provider: string
  model: string
  credentialSource?: string
  intelligenceLevel?: string
  speed?: string
  /**
   * Optional. When omitted, the chat host falls back to its own
   * default (today: `'auto-approve'`). The string is validated by
   * the host before being persisted onto the conversation.
   */
  permissionMode?: BrowserShellPermissionMode
  chatMode?: BrowserShellChatMode
}

export interface NewtabStartChatPayload {
  prompt: string
  runtime?: NewtabStartChatRuntime
  mentionContexts?: MentionContextDescriptor[]
  htmlContent?: string
  imageAttachments?: ChatAttachment[]
  quoteAttachments?: ChatQuoteAttachment[]
  /** Stable idempotency key and optimistic-transcript reconciliation id. */
  clientMessageId?: string
  /** Plain-text bubble label before attachment transport notes are appended. */
  displayText?: string
  tabAttachments?: BrowserTabAttachmentDescriptor[]
}

type NewtabOpenUrlPost = (channel: 'newtab:open-url', payload: { url: string; fullscreen?: boolean }) => void
type NewtabOpenUrlInSplitPost = (channel: 'newtab:open-url-in-split', payload: { url: string }) => void
type NewtabStartChatPost = (
  channel: 'newtab:start-chat',
  payload: NewtabStartChatPayload,
) => void
type NewtabAttachFilesPost = (channel: 'newtab:attach-files', payload: Record<string, never>) => void
type NewtabAttachProjectPost = (channel: 'newtab:attach-project', payload: { requestId: string }) => void
type NewtabRemoveProjectPost = (channel: 'newtab:remove-project', payload: Record<string, never>) => void
type NewtabArchiveRecentProjectPost = (
  channel: 'newtab:archive-recent-project',
  payload: { path: string },
) => void
type NewtabRestoreArchivedProjectPost = (
  channel: 'newtab:restore-archived-project',
  payload: { path: string },
) => void
type NewtabDeleteArchivedProjectPost = (
  channel: 'newtab:delete-archived-project',
  payload: { path: string },
) => void
type NewtabDefaultBrowserStatusPost = (
  channel: 'newtab:default-browser-status-request',
  payload: Record<string, never>
) => void
type NewtabSetDefaultBrowserPost = (
  channel: 'newtab:set-default-browser',
  payload: { requestId: string }
) => void
type NewtabSetDefaultChatPermissionsPost = (
  channel: 'newtab:set-default-chat-permissions',
  payload: { permissionMode: BrowserShellPermissionMode }
) => void
type NewtabSetDefaultChatEffortPost = (
  channel: 'newtab:set-default-chat-effort',
  payload: { effort: PiCodexIntelligenceLevel }
) => void
type NewtabSelectRecentProjectPost = (
  channel: 'newtab:select-recent-project',
  payload: {
    path: string
    label: string
    kind?: BrowserShellWorkspaceKind
    workspaceId?: string
    sourceProjectPath?: string
  },
) => void

type ContentViewPageCommandBridge = {
  readonly info?: {
    readonly allowedPageChannels?: readonly string[]
  }
}

export function buildStartChatCommandUrl(prompt: string): string {
  const params = new URLSearchParams({ startChat: '1', prompt })
  return `${NEWTAB_START_CHAT_COMMAND_ORIGIN}/?${params.toString()}`
}

export const NEWTAB_ATTACH_PROJECT_HASH_PREFIX = 'attach-project'
export const NEWTAB_ATTACH_FILES_HASH_PREFIX = 'attach-files'
export const NEWTAB_REMOVE_PROJECT_HASH_PREFIX = 'remove-project'
export const NEWTAB_SELECT_RECENT_PROJECT_HASH_PREFIX = 'select-recent-project'
export const NEWTAB_START_CHAT_HASH_PREFIX = 'start-chat'
export const NEWTAB_OPEN_URL_HASH_PREFIX = 'open-url'
export const NEWTAB_OPEN_URL_IN_SPLIT_HASH_PREFIX = 'open-url-in-split'
export const NEWTAB_SET_DEFAULT_BROWSER_HASH_PREFIX = 'set-default-browser'

export function parseNewtabStartChatCommandUrl(rawUrl: string | undefined): string | null {
  try {
    if (!rawUrl) return null
    const url = new URL(rawUrl)
    if (!isNewtabCommandUrl(url)) return null
    const surfaceName = parseRadiusCoreSurfaceUrl(rawUrl)?.surfaceName
    const isRadiusCoreNewtabCommand = surfaceName === 'newtab' || surfaceName === 'chat'
    const isLegacyPathCommand = !isRadiusCoreNewtabCommand && url.pathname === '/start-chat'
    const isRoutedQueryCommand =
      (isRadiusCoreNewtabCommand || url.pathname === '/' || url.pathname === '') &&
      url.searchParams.get('startChat') === '1'
    if (!isLegacyPathCommand && !isRoutedQueryCommand) return null
    const prompt = url.searchParams.get('prompt')?.trim()
    return prompt || null
  } catch {
    return null
  }
}

/**
 * Common preamble for every hash-encoded newtab command: validate the
 * URL origin / protocol / hostname, confirm the hash starts with the
 * given `prefix-`, and parse the `?...` query that follows. Returns
 * the result of `mapParams` so each command can extract just its own
 * fields.
 *
 * Lifts the shared boilerplate out of every `parse*` / `is*` site so
 * adding a new newtab command is one declaration block instead of
 * three near-identical functions.
 */
function withNewtabHashUrl<T>(
  rawUrl: string | undefined,
  prefix: string,
  mapParams: (params: URLSearchParams) => T | null,
): T | null {
  try {
    if (!rawUrl) return null
    const url = new URL(rawUrl)
    if (!isNewtabCommandUrl(url)) return null
    const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash
    if (!hash.startsWith(`${prefix}-`)) return null
    const queryIndex = hash.indexOf('?')
    if (queryIndex < 0) return null
    return mapParams(new URLSearchParams(hash.slice(queryIndex + 1)))
  } catch {
    return null
  }
}

/**
 * Coerce a `URLSearchParams` (or any source of `provider` / `model` /
 * `permissionMode` strings) into a {@link NewtabStartChatRuntime}.
 *
 * The validation contract (provider + model both required and
 * non-empty; permissionMode narrowed to the
 * {@link BrowserShellPermissionMode} enum) is the source of truth
 * for both the hash-URL fallback parser here and the typed-bridge
 * payload extractor in
 * `renderer/features/tabs/internal-pages/newtab-command-table.ts`.
 */
export function parseNewtabStartChatRuntime(input: {
  provider?: string | null
  model?: string | null
  credentialSource?: string | null
  intelligenceLevel?: string | null
  speed?: string | null
  permissionMode?: string | null
  chatMode?: string | null
}): NewtabStartChatRuntime | null {
  const provider = input.provider?.trim()
  const model = input.model?.trim()
  if (!provider || !model) return null
  const credentialSource = input.credentialSource?.trim()
  const intelligenceLevel = input.intelligenceLevel?.trim()
  const speed = input.speed?.trim()
  const permissionMode = input.permissionMode?.trim()
  const chatMode = input.chatMode?.trim()
  return {
    provider,
    model,
    ...(credentialSource ? { credentialSource } : {}),
    ...(intelligenceLevel ? { intelligenceLevel } : {}),
    ...(speed ? { speed } : {}),
    ...(isBrowserShellPermissionMode(permissionMode) ? { permissionMode } : {}),
    ...(chatMode === 'agent' || chatMode === 'plan'
      ? { chatMode }
      : {}),
  }
}

export function parseNewtabStartChatHashCommandUrl(rawUrl: string | undefined): string | null {
  return parseStartChatHashParams(rawUrl)?.prompt ?? null
}

/**
 * Pulls the optional runtime selection from a same-page start-chat hash URL.
 * Kept separate from {@link parseNewtabStartChatHashCommandUrl} so existing
 * call sites (and tests) that only need the prompt do not have to switch
 * to a structured return type.
 */
export function parseNewtabStartChatRuntimeFromHashUrl(
  rawUrl: string | undefined,
): NewtabStartChatRuntime | null {
  return parseStartChatHashParams(rawUrl)?.runtime ?? null
}

export function parseNewtabStartChatHtmlContentFromHashUrl(
  rawUrl: string | undefined,
): string | null {
  return parseStartChatHashParams(rawUrl)?.htmlContent ?? null
}

function parseStartChatHashParams(
  rawUrl: string | undefined,
): { prompt: string; runtime: NewtabStartChatRuntime | null; htmlContent: string | null } | null {
  return withNewtabHashUrl(rawUrl, NEWTAB_START_CHAT_HASH_PREFIX, (params) => {
    const prompt = params.get('prompt')?.trim()
    if (!prompt) return null
    const htmlContent = params.get('htmlContent')?.trim() || null
    const runtime = parseNewtabStartChatRuntime({
      provider: params.get('provider'),
      model: params.get('model'),
      credentialSource: params.get('credentialSource'),
      intelligenceLevel: params.get('intelligenceLevel'),
      speed: params.get('speed'),
      permissionMode: params.get('permissionMode'),
      chatMode: params.get('chatMode'),
    })
    return { prompt, runtime, htmlContent }
  })
}

export function parseNewtabOpenUrlHashCommandUrl(rawUrl: string | undefined): string | null {
  return withNewtabHashUrl(rawUrl, NEWTAB_OPEN_URL_HASH_PREFIX, (params) => {
    const targetUrl = params.get('url')?.trim()
    return targetUrl || null
  })
}

export function parseNewtabOpenUrlInSplitHashCommandUrl(rawUrl: string | undefined): string | null {
  return withNewtabHashUrl(rawUrl, NEWTAB_OPEN_URL_IN_SPLIT_HASH_PREFIX, (params) => {
    const targetUrl = params.get('url')?.trim()
    return targetUrl || null
  })
}

function newtabHashSignal(rawUrl: string | undefined, prefix: string): boolean {
  try {
    if (!rawUrl) return false
    const url = new URL(rawUrl)
    if (!isNewtabCommandUrl(url)) return false
    const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash
    return hash.startsWith(prefix)
  } catch {
    return false
  }
}

export function isNewtabAttachProjectCommandUrl(rawUrl: string | undefined): boolean {
  return newtabHashSignal(rawUrl, NEWTAB_ATTACH_PROJECT_HASH_PREFIX)
}

export function parseNewtabAttachProjectCommandUrl(
  rawUrl: string | undefined,
): { requestId?: string } | null {
  try {
    if (!rawUrl) return null
    const url = new URL(rawUrl)
    if (!isNewtabCommandUrl(url)) return null
    const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash
    if (!hash.startsWith(NEWTAB_ATTACH_PROJECT_HASH_PREFIX)) return null
    const queryIndex = hash.indexOf('?')
    if (queryIndex < 0) return {}
    const params = new URLSearchParams(hash.slice(queryIndex + 1))
    const requestId = params.get('requestId')?.trim()
    return requestId ? { requestId } : {}
  } catch {
    return null
  }
}

export function isNewtabAttachFilesCommandUrl(rawUrl: string | undefined): boolean {
  return newtabHashSignal(rawUrl, NEWTAB_ATTACH_FILES_HASH_PREFIX)
}

export function isNewtabRemoveProjectCommandUrl(rawUrl: string | undefined): boolean {
  return newtabHashSignal(rawUrl, NEWTAB_REMOVE_PROJECT_HASH_PREFIX)
}

export function parseNewtabSelectRecentProjectCommandUrl(
  rawUrl: string | undefined,
): {
  path: string
  label: string
  kind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
} | null {
  return withNewtabHashUrl(rawUrl, NEWTAB_SELECT_RECENT_PROJECT_HASH_PREFIX, (params) => {
    const path = params.get('path')?.trim()
    const label = params.get('label')?.trim()
    if (!path || !label) return null
    const kind = params.get('kind')?.trim()
    const workspaceId = params.get('workspaceId')?.trim()
    const sourceProjectPath = params.get('sourceProjectPath')?.trim()
    return {
      path,
      label,
      ...(kind === 'worktree' || kind === 'project' ? { kind } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      ...(sourceProjectPath ? { sourceProjectPath } : {}),
    }
  })
}

export function parseNewtabSetDefaultBrowserCommandUrl(
  rawUrl: string | undefined,
): { requestId: string } | null {
  return withNewtabHashUrl(rawUrl, NEWTAB_SET_DEFAULT_BROWSER_HASH_PREFIX, (params) => {
    const requestId = params.get('requestId')?.trim()
    return requestId ? { requestId } : null
  })
}

export function sendNewtabOpenUrl(post: NewtabOpenUrlPost, url: string): void {
  post('newtab:open-url', { url, fullscreen: true })
  emitNewtabHashFallback('newtab:open-url', NEWTAB_OPEN_URL_HASH_PREFIX, new URLSearchParams({ url }))
}

export function sendNewtabOpenUrlInSplit(post: NewtabOpenUrlInSplitPost, url: string): void {
  post('newtab:open-url-in-split', { url })
  emitNewtabHashFallback(
    'newtab:open-url-in-split',
    NEWTAB_OPEN_URL_IN_SPLIT_HASH_PREFIX,
    new URLSearchParams({ url }),
  )
}

export function sendNewtabStartChat(
  post: NewtabStartChatPost,
  prompt: string,
  runtime?: NewtabStartChatRuntime,
  mentionContexts?: MentionContextDescriptor[],
  htmlContent?: string,
  imageAttachments?: ChatAttachment[],
): void {
  const trimmedHtmlContent = htmlContent?.trim()
  const payload = {
    prompt,
    ...(runtime ? { runtime } : {}),
    ...(mentionContexts?.length ? { mentionContexts } : {}),
    ...(trimmedHtmlContent ? { htmlContent: trimmedHtmlContent } : {}),
    ...(imageAttachments?.length ? { imageAttachments } : {}),
  }
  post('newtab:start-chat', payload)
  const hashParams = new URLSearchParams({ prompt })
  if (trimmedHtmlContent) hashParams.set('htmlContent', trimmedHtmlContent)
  if (runtime) {
    hashParams.set('provider', runtime.provider)
    hashParams.set('model', runtime.model)
    if (runtime.credentialSource) hashParams.set('credentialSource', runtime.credentialSource)
    if (runtime.intelligenceLevel) hashParams.set('intelligenceLevel', runtime.intelligenceLevel)
    if (runtime.speed) hashParams.set('speed', runtime.speed)
    if (runtime.permissionMode) {
      hashParams.set('permissionMode', runtime.permissionMode)
    }
    if (runtime.chatMode) {
      hashParams.set('chatMode', runtime.chatMode)
    }
  }
  emitNewtabHashSignal(NEWTAB_START_CHAT_HASH_PREFIX, hashParams)
}

export function sendNewtabSetDefaultChatPermissions(
  post: NewtabSetDefaultChatPermissionsPost,
  permissionMode: BrowserShellPermissionMode,
): void {
  post('newtab:set-default-chat-permissions', { permissionMode })
}

export function sendNewtabSetDefaultChatEffort(
  post: NewtabSetDefaultChatEffortPost,
  effort: PiCodexIntelligenceLevel,
): void {
  post('newtab:set-default-chat-effort', { effort })
}

export function sendNewtabAttachFiles(post: NewtabAttachFilesPost): void {
  post('newtab:attach-files', {})
  emitNewtabHashSignal(NEWTAB_ATTACH_FILES_HASH_PREFIX)
}

export function sendNewtabDefaultBrowserStatusRequest(post: NewtabDefaultBrowserStatusPost): void {
  post('newtab:default-browser-status-request', {})
}

export function sendNewtabSetDefaultBrowser(post: NewtabSetDefaultBrowserPost): void {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const payload = { requestId }
  post('newtab:set-default-browser', payload)
  emitNewtabHashSignal(
    NEWTAB_SET_DEFAULT_BROWSER_HASH_PREFIX,
    new URLSearchParams(payload),
  )
}

// Hash-only changes are same-document: they update the URL the host
// observes via observeState, but do NOT cause a navigation/reload of the
// mounted page (no flash, no blank screen). Use a fresh timestamp so every
// click is a new URL even after the host clears the hash.
function emitNewtabHashSignal(prefix: string, params?: URLSearchParams): void {
  const query = params ? `?${params.toString()}` : ''
  window.location.hash = `${prefix}-${Date.now()}${query}`
}

function contentViewPageHasChannel(channel: string): boolean {
  if (typeof window === 'undefined') return false
  const bridge = (window as Window & { contentViewPage?: ContentViewPageCommandBridge }).contentViewPage
  const allowedPageChannels = bridge?.info?.allowedPageChannels
  return Array.isArray(allowedPageChannels) && allowedPageChannels.includes(channel)
}

function emitNewtabHashFallback(channel: string, prefix: string, params?: URLSearchParams): void {
  if (contentViewPageHasChannel(channel)) return
  emitNewtabHashSignal(prefix, params)
}

export function sendNewtabAttachProject(post: NewtabAttachProjectPost): void {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const payload = { requestId }
  post('newtab:attach-project', payload)
  emitNewtabHashSignal(NEWTAB_ATTACH_PROJECT_HASH_PREFIX, new URLSearchParams(payload))
}

export function sendNewtabRemoveProject(post: NewtabRemoveProjectPost): void {
  post('newtab:remove-project', {})
  emitNewtabHashSignal(NEWTAB_REMOVE_PROJECT_HASH_PREFIX)
}

export function sendNewtabArchiveRecentProject(
  post: NewtabArchiveRecentProjectPost,
  path: string,
): void {
  post('newtab:archive-recent-project', { path })
}

export function sendNewtabRestoreArchivedProject(
  post: NewtabRestoreArchivedProjectPost,
  path: string,
): void {
  post('newtab:restore-archived-project', { path })
}

export function sendNewtabDeleteArchivedProject(
  post: NewtabDeleteArchivedProjectPost,
  path: string,
): void {
  post('newtab:delete-archived-project', { path })
}

export function sendNewtabSelectRecentProject(
  post: NewtabSelectRecentProjectPost,
  payload: {
    path: string
    label: string
    kind?: BrowserShellWorkspaceKind
    workspaceId?: string
    sourceProjectPath?: string
  },
): void {
  post('newtab:select-recent-project', payload)
  const hashParams = new URLSearchParams({ path: payload.path, label: payload.label })
  if (payload.kind) hashParams.set('kind', payload.kind)
  if (payload.workspaceId) hashParams.set('workspaceId', payload.workspaceId)
  if (payload.sourceProjectPath) hashParams.set('sourceProjectPath', payload.sourceProjectPath)
  emitNewtabHashSignal(
    NEWTAB_SELECT_RECENT_PROJECT_HASH_PREFIX,
    hashParams,
  )
}
