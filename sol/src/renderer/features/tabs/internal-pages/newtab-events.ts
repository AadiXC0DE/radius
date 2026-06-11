/**
 * Window-level event bus that fans newtab-page signals (start-chat,
 * attach/remove-project, ready) out from the contentview observer to the
 * renderer hooks that react to them. Centralised here so the dispatch +
 * subscribe pair for each event lives in one place instead of being repeated
 * in `use-contentview-runtime.ts`.
 */

import type { ChatAttachment, MentionContextDescriptor } from '@inspector/contracts'
import type { BrowserShellChatMode, BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'

type NewtabEventDetailWithTabId = { browserTabId: number }
export type NewtabNavigationMode = 'push' | 'replace'

export interface NewtabRuntimeSelectionRequest {
  provider: string
  model: string
  intelligenceLevel?: string
  speed?: string
  permissionMode?: BrowserShellPermissionMode
  chatMode?: BrowserShellChatMode
}

interface NewtabEventBridge<T extends object> {
  dispatch: (detail: T) => void
  subscribe: (handler: (detail: T) => void) => () => void
}

function createNewtabEventBridge<T extends object>(
  eventName: string,
  isValid: (detail: T | undefined) => detail is T,
): NewtabEventBridge<T> {
  return {
    dispatch(detail: T): void {
      window.dispatchEvent(new CustomEvent(eventName, { detail }))
    },
    subscribe(handler: (detail: T) => void): () => void {
      const onEvent = (event: Event) => {
        const detail = (event as CustomEvent<T>).detail
        if (isValid(detail)) handler(detail)
      }
      window.addEventListener(eventName, onEvent)
      return () => window.removeEventListener(eventName, onEvent)
    },
  }
}

function hasBrowserTabId(detail: NewtabEventDetailWithTabId | undefined): detail is NewtabEventDetailWithTabId {
  return typeof detail?.browserTabId === 'number'
}

export type NewtabStartChatRequest = NewtabEventDetailWithTabId & {
  prompt: string
  navigationMode?: NewtabNavigationMode
  runtime?: NewtabRuntimeSelectionRequest
  mentionContexts?: MentionContextDescriptor[]
  htmlContent?: string
  imageAttachments?: ChatAttachment[]
}
export type NewtabAttachFilesRequest = NewtabEventDetailWithTabId
export type NewtabAttachProjectRequest = NewtabEventDetailWithTabId
export type NewtabRemoveProjectRequest = NewtabEventDetailWithTabId
export type NewtabSelectRecentProjectRequest = NewtabEventDetailWithTabId & {
  path: string
  label: string
  kind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
}
export type NewtabReadyRequest = NewtabEventDetailWithTabId

function isNavigationMode(value: unknown): value is NewtabNavigationMode {
  return value === undefined || value === 'push' || value === 'replace'
}

function isRuntimeSelection(value: unknown): value is NewtabRuntimeSelectionRequest | undefined {
  if (value === undefined) return true
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<NewtabRuntimeSelectionRequest>
  if (typeof candidate.provider !== 'string' || candidate.provider.length === 0) return false
  if (typeof candidate.model !== 'string' || candidate.model.length === 0) return false
  if (candidate.intelligenceLevel !== undefined && typeof candidate.intelligenceLevel !== 'string') return false
  if (candidate.speed !== undefined && typeof candidate.speed !== 'string') return false
  const validPermissionMode = candidate.permissionMode === undefined || (
    candidate.permissionMode === 'auto-approve'
    || candidate.permissionMode === 'ask'
    || candidate.permissionMode === 'default'
  )
  const validChatMode = (
    candidate.chatMode === undefined
    || candidate.chatMode === 'agent'
    || candidate.chatMode === 'plan'
  )
  return validPermissionMode && validChatMode
}

function isMentionContexts(value: unknown): value is MentionContextDescriptor[] | undefined {
  if (value === undefined) return true
  if (!Array.isArray(value)) return false
  return value.every((item) => {
    if (!item || typeof item !== 'object') return false
    const candidate = item as Partial<MentionContextDescriptor>
    return typeof candidate.path === 'string' && candidate.path.length > 0
  })
}

function isImageAttachments(value: unknown): value is ChatAttachment[] | undefined {
  if (value === undefined) return true
  if (!Array.isArray(value)) return false
  return value.every((item) => {
    if (!item || typeof item !== 'object') return false
    const candidate = item as Partial<ChatAttachment>
    return (
      typeof candidate.originalName === 'string'
      && candidate.originalName.length > 0
      && (candidate.id === undefined || typeof candidate.id === 'string')
      && (candidate.absolutePath === undefined || typeof candidate.absolutePath === 'string')
      && (candidate.relativePath === undefined || typeof candidate.relativePath === 'string')
      && (candidate.mimeType === undefined || typeof candidate.mimeType === 'string')
      && (candidate.size === undefined || typeof candidate.size === 'number')
      && (candidate.createdAt === undefined || typeof candidate.createdAt === 'number')
      && (candidate.dataUrl === undefined || typeof candidate.dataUrl === 'string')
    )
  })
}

const startChat = createNewtabEventBridge<NewtabStartChatRequest>(
  'browser-shell:newtab-start-chat',
  (detail): detail is NewtabStartChatRequest =>
    typeof detail?.prompt === 'string'
    && hasBrowserTabId(detail)
    && isNavigationMode(detail.navigationMode)
    && isRuntimeSelection(detail.runtime)
    && isMentionContexts(detail.mentionContexts)
    && (detail.htmlContent === undefined || typeof detail.htmlContent === 'string')
    && isImageAttachments(detail.imageAttachments),
)

const attachProject = createNewtabEventBridge<NewtabAttachProjectRequest>(
  'browser-shell:newtab-attach-project',
  (detail): detail is NewtabAttachProjectRequest => hasBrowserTabId(detail),
)

const attachFiles = createNewtabEventBridge<NewtabAttachFilesRequest>(
  'browser-shell:newtab-attach-files',
  (detail): detail is NewtabAttachFilesRequest => hasBrowserTabId(detail),
)

const removeProject = createNewtabEventBridge<NewtabRemoveProjectRequest>(
  'browser-shell:newtab-remove-project',
  (detail): detail is NewtabRemoveProjectRequest => hasBrowserTabId(detail),
)

const selectRecentProject = createNewtabEventBridge<NewtabSelectRecentProjectRequest>(
  'browser-shell:newtab-select-recent-project',
  (detail): detail is NewtabSelectRecentProjectRequest =>
    hasBrowserTabId(detail)
    && typeof detail.path === 'string'
    && detail.path.length > 0
    && typeof detail.label === 'string'
    && detail.label.length > 0
    && (
      detail.kind === undefined ||
      detail.kind === 'project' ||
      detail.kind === 'worktree'
    )
    && (detail.workspaceId === undefined || typeof detail.workspaceId === 'string')
    && (detail.sourceProjectPath === undefined || typeof detail.sourceProjectPath === 'string'),
)

const ready = createNewtabEventBridge<NewtabReadyRequest>(
  'browser-shell:newtab-ready',
  (detail): detail is NewtabReadyRequest => hasBrowserTabId(detail),
)

export const dispatchNewtabStartChat = startChat.dispatch
export const subscribeToNewtabStartChat = startChat.subscribe

export const dispatchNewtabAttachProject = attachProject.dispatch
export const subscribeToNewtabAttachProject = attachProject.subscribe

export const dispatchNewtabAttachFiles = attachFiles.dispatch
export const subscribeToNewtabAttachFiles = attachFiles.subscribe

export const dispatchNewtabRemoveProject = removeProject.dispatch
export const subscribeToNewtabRemoveProject = removeProject.subscribe

export const dispatchNewtabSelectRecentProject = selectRecentProject.dispatch
export const subscribeToNewtabSelectRecentProject = selectRecentProject.subscribe

export const dispatchNewtabReady = ready.dispatch
export const subscribeToNewtabReady = ready.subscribe
