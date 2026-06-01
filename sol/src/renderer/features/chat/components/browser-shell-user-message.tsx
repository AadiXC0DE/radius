import * as React from 'react'
import {
  UserMessage,
} from '@inspector/chat-ui/UserMessage'
import type {
  ChatInputModelOption,
  ChatScrollableTranscriptUserMessageRenderArgs,
} from '@inspector/chat-ui'

import { createBrowserShellChatInputExtensions } from '@renderer/features/chat/input/browser-shell-chat-input-extensions'
import {
  isRuntimeProvider,
  modelsForProvider,
  PROVIDER_OPTIONS,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'

import type { UserMessageAdapters } from '../host/hooks/use-user-message-adapters'
import type { ProviderConnectionStatus, UserMessageEntry } from './chat-surface.helpers'

/**
 * Module-shared TipTap extension array for the read-only user-message
 * bubble. We disable live `@`-suggestion + slash-command suggestions
 * (those are composer-only behaviours), but the mention NODE extension
 * is still registered so HTML chips like
 * `<span data-type="mention" class="mention" data-path="browser-tab"
 * data-url="…">…</span>` parse correctly into the
 * `BrowserShellMentionNode` view. Without this the bubble's TipTap
 * silently drops mention nodes and the chip flattens to its label.
 *
 * Built once at module scope (rather than per-render via `useMemo`)
 * because every bubble shares the same read-only configuration.
 */
const READ_ONLY_BUBBLE_EXTENSIONS = createBrowserShellChatInputExtensions({
  enableSlashCommands: false,
  enableBrowserTabMentions: false,
})

interface BrowserShellUserMessageProps {
  entry: UserMessageEntry
  args: ChatScrollableTranscriptUserMessageRenderArgs
  runtime: { provider: string; model: string }
  modelOptions: ChatInputModelOption[]
  providerConnectionStatus: ProviderConnectionStatus
  refreshConnectionStatus: () => void
  workspacePath?: string
  adapters: UserMessageAdapters
}

/**
 * Browser-shell wrapper around the shared `<UserMessage>` so the chat
 * surface only needs to pass per-entry data + the host-level state
 * without re-deriving model options or routing the resubmit/attachment
 * adapters per render.
 *
 * Centralises the per-entry provider + initial-model-options resolution
 * (entry-recorded provider wins; falls back to the runtime selection)
 * so both the layout and tests can rely on a single source of truth.
 */
function BrowserShellUserMessageImpl({
  entry,
  args,
  runtime,
  modelOptions,
  providerConnectionStatus,
  refreshConnectionStatus,
  workspacePath,
  adapters,
}: BrowserShellUserMessageProps) {
  const provider = entry.providerId && isRuntimeProvider(entry.providerId)
    ? entry.providerId
    : runtime.provider
  const initialModelOptions = isRuntimeProvider(provider)
    ? modelsForProvider(provider)
    : modelOptions

  return (
    <UserMessage
      text={entry.htmlContent ?? entry.text ?? ''}
      contentAsHTML={Boolean(entry.htmlContent)}
      messageKey={`user-${entry.key}`}
      messageIndex={args.index}
      historyIndex={entry.messageIndex}
      turnIndex={entry.turnIndex}
      attachments={entry.imageAttachments}
      sentAt={entry.sentAt}
      copyText={args.copyText}
      providerOptions={PROVIDER_OPTIONS}
      modelOptions={initialModelOptions}
      defaultProvider={provider}
      defaultModel={entry.modelId ?? runtime.model}
      providerConnectionStatus={providerConnectionStatus}
      refreshConnectionStatus={refreshConnectionStatus}
      onProviderChange={adapters.onProviderChange}
      resolveAttachmentUrl={adapters.resolveAttachmentUrl}
      workspacePath={workspacePath}
      onResubmitMessage={adapters.onResubmitMessage}
      visualStyle={args.visualStyle}
      editorExtensions={READ_ONLY_BUBBLE_EXTENSIONS}
    />
  )
}

export const BrowserShellUserMessage = React.memo(
  BrowserShellUserMessageImpl,
  (prev, next) =>
    prev.entry === next.entry &&
    prev.args.index === next.args.index &&
    prev.args.isDimmed === next.args.isDimmed &&
    prev.args.dimOpacity === next.args.dimOpacity &&
    prev.args.visualStyle === next.args.visualStyle &&
    prev.runtime.provider === next.runtime.provider &&
    prev.runtime.model === next.runtime.model &&
    prev.modelOptions === next.modelOptions &&
    prev.providerConnectionStatus === next.providerConnectionStatus &&
    prev.refreshConnectionStatus === next.refreshConnectionStatus &&
    prev.workspacePath === next.workspacePath &&
    prev.adapters === next.adapters,
)
