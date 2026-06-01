/**
 * ChatTranscript — host-agnostic agent-run renderer.
 *
 * Iterates over user messages + agent runs in turn order and delegates the
 * actual item rendering to `renderUserMessage` and `renderAgentItem` host
 * callbacks. The default `renderAgentItem` formats common item kinds
 * (assistant text, tool calls, system notices) with reasonable fallbacks so
 * minimal hosts (e.g. browser-shell) can render something without wiring
 * their own item views.
 *
 * Inspector continues to use the richer `ChatMessageList` shell that
 * decorates with its workspace-specific UI (resubmit, edit, attachments).
 */
import * as React from 'react'

import type { AgentEventItem, AgentRunEntry } from '@inspector/chat-core'
import { AgentEventPayloadWrapper } from '../agent-items/AgentEventPayloadWrapper'

export interface UserMessageEntryLike {
  key: string
  turnIndex: number
  text: string
}

export interface ChatTranscriptProps<TUser extends UserMessageEntryLike = UserMessageEntryLike> {
  userMessageEntries: TUser[]
  agentRunEntries: AgentRunEntry[]
  /** Render callback for the user message (host UI). */
  renderUserMessage?: (entry: TUser, index: number) => React.ReactNode
  /** Render callback for an individual agent item. Defaults to a minimal renderer. */
  renderAgentItem?: (item: AgentEventItem, isLast: boolean) => React.ReactNode
  /** Optional empty-state when there are no entries. */
  emptyState?: React.ReactNode
  /** Optional className applied to the outer container. */
  className?: string
}

const DEFAULT_TEXT_CLASSNAME =
  'whitespace-pre-wrap text-sm leading-relaxed text-neutral-800 dark:text-neutral-100'

/** Best-effort text extraction from an AgentEventItem for the default renderer. */
function defaultRenderAgentItem(item: AgentEventItem): React.ReactNode {
  switch (item.kind) {
    case 'assistant':
      return <div className={DEFAULT_TEXT_CLASSNAME}>{item.text}</div>
    case 'thinking':
      if (!item.text) return null
      return (
        <div className="text-xs italic text-neutral-500 dark:text-neutral-400">{item.text}</div>
      )
    case 'tool':
      return (
        <div className="text-xs text-neutral-600 dark:text-neutral-400">
          <span className="font-medium">{item.label || item.toolName || 'Tool'}</span>
          {item.status === 'started' || item.status === 'streaming' ? '…' : ''}
        </div>
      )
    case 'system':
      return (
        <div className="text-xs text-neutral-500 dark:text-neutral-400">{item.message}</div>
      )
    case 'error':
      return (
        <div className="text-xs text-rose-600 dark:text-rose-400">{item.message}</div>
      )
    default:
      return null
  }
}

function defaultRenderUserMessage(entry: UserMessageEntryLike): React.ReactNode {
  return (
    <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100">
      {entry.text}
    </div>
  )
}

interface OrderedItem<TUser extends UserMessageEntryLike> {
  kind: 'user' | 'agent'
  turnIndex: number
  key: string
  user?: TUser
  agent?: AgentRunEntry
}

export function ChatTranscript<TUser extends UserMessageEntryLike = UserMessageEntryLike>({
  userMessageEntries,
  agentRunEntries,
  renderUserMessage = defaultRenderUserMessage,
  renderAgentItem = defaultRenderAgentItem,
  emptyState = null,
  className,
}: ChatTranscriptProps<TUser>): React.ReactElement {
  const ordered = React.useMemo(() => {
    const items: OrderedItem<TUser>[] = []
    for (const entry of userMessageEntries) {
      items.push({ kind: 'user', turnIndex: entry.turnIndex, key: `user-${entry.key}`, user: entry })
    }
    for (const entry of agentRunEntries) {
      items.push({ kind: 'agent', turnIndex: entry.turnIndex, key: `agent-${entry.key}`, agent: entry })
    }
    items.sort((a, b) => {
      if (a.turnIndex !== b.turnIndex) return a.turnIndex - b.turnIndex
      // user before agent within the same turn
      return a.kind === 'user' ? -1 : 1
    })
    return items
  }, [userMessageEntries, agentRunEntries])

  if (ordered.length === 0) {
    return <div className={className}>{emptyState}</div>
  }

  return (
    <div className={className}>
      {ordered.map((item, index) => {
        if (item.kind === 'user' && item.user) {
          return (
            <div key={item.key} className="px-2 py-1">
              {renderUserMessage(item.user, index)}
            </div>
          )
        }
        if (item.kind === 'agent' && item.agent) {
          const itemCount = item.agent.items.length
          // The first agent item gets `pt-7` (28px) so its top edge lines up
          // with where the host's pending `PlanningView` sits when no items
          // exist yet (transcript `pb-4` 16px + planning wrapper `pt-3` 12px).
          // Without this, the visible content jumps up ~28px the moment the
          // first thinking/tool item arrives and replaces the planning view.
          let renderedFirstIndex = -1
          return (
            <div key={item.key} className="space-y-1">
              {item.agent.items.map((agentItem, idx) => {
                const rendered = renderAgentItem(agentItem, idx === itemCount - 1)
                if (!rendered) return null
                if (renderedFirstIndex === -1) renderedFirstIndex = idx
                const isFirstRendered = idx === renderedFirstIndex
                return (
                  <div
                    key={agentItem.key || `${item.key}-${idx}`}
                    className={`px-2 pb-1${isFirstRendered ? ' pt-7' : ''}`}
                  >
                    <AgentEventPayloadWrapper item={agentItem}>{rendered}</AgentEventPayloadWrapper>
                  </div>
                )
              })}
            </div>
          )
        }
        return null
      })}
    </div>
  )
}
