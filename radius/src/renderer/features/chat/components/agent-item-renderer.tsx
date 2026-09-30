import type { AgentEventItem, ToolItem } from '@inspector/chat-core'
import * as React from 'react'
import {
  MemoryCitationsView,
  SharedAgentItemRenderer,
  SharedStreamingAgentItemRenderer,
  type SharedToolRenderOptions,
} from '@inspector/chat-ui/agent-items'
import { ExploreView, ToolEventRenderer } from '@inspector/chat-ui/tools'

import { CitationAwareAssistantText } from './citation-aware-assistant-text'
import { useCitationSources } from './citation-source-context'

interface AgentItemRendererProps {
  item: AgentEventItem
  isStreaming: boolean
}

type ReplayDebugItem = {
  kind: string
  key: string
  runId?: string
  callId?: string
  toolName?: string
  status?: string
  label?: string
  args?: unknown
  success?: unknown
  error?: unknown
  streamingOutputLength?: number
}

declare global {
  interface Window {
    __BROWSER_SHELL_REPLAY_DEBUG_ENABLED__?: boolean
    __BROWSER_SHELL_REPLAY_DEBUG_ITEMS__?: Record<string, ReplayDebugItem>
  }
}

function isReplayDebugEnabled(): boolean {
  return window.__BROWSER_SHELL_REPLAY_DEBUG_ENABLED__ === true
}

function getToolPayload(item: ToolItem) {
  return item.payload && typeof item.payload === 'object'
    ? item.payload as {
        args?: unknown
        result?: { success?: unknown; error?: unknown }
        streamingOutput?: string
      }
    : {}
}

function toReplayDebugItem(item: AgentEventItem): ReplayDebugItem {
  if (item.kind === 'tool') {
    const payload = getToolPayload(item)
    return {
      kind: item.kind,
      key: item.key,
      runId: item.runId,
      callId: item.callId,
      toolName: item.toolName,
      status: item.status,
      label: item.label,
      args: payload.args,
      success: payload.result?.success,
      error: payload.result?.error,
      streamingOutputLength: payload.streamingOutput?.length ?? 0,
    }
  }

  return {
    kind: item.kind,
    key: item.key,
    runId: 'runId' in item ? item.runId : undefined,
  }
}

function ReplayDebugItemWrapper({
  item,
  children,
}: {
  item: AgentEventItem
  children: React.ReactNode
}) {
  React.useEffect(() => {
    window.__BROWSER_SHELL_REPLAY_DEBUG_ITEMS__ ??= {}
    window.__BROWSER_SHELL_REPLAY_DEBUG_ITEMS__[item.key] = toReplayDebugItem(item)
  }, [item])

  const toolItem = item.kind === 'tool' ? item : null
  const payload = toolItem ? getToolPayload(toolItem) : {}
  const success = payload.result?.success
  const files = success && typeof success === 'object' && Array.isArray((success as { files?: unknown }).files)
    ? (success as { files: unknown[] }).files
    : []

  return (
    <div
      data-replay-agent-item=""
      data-replay-item-kind={item.kind}
      data-replay-item-key={item.key}
      data-replay-run-id={'runId' in item ? item.runId : undefined}
      data-replay-call-id={toolItem?.callId}
      data-replay-tool-name={toolItem?.toolName}
      data-replay-tool-status={toolItem?.status}
      data-replay-file-count={files.length || undefined}
    >
      {children}
    </div>
  )
}

/**
 * Conditional debug wrapper. In production this is the identity
 * function (returns `children` directly with zero overhead — no extra
 * DOM node, no `useEffect`, no global mutation). In replay tests the
 * harness flips `window.__BROWSER_SHELL_REPLAY_DEBUG_ENABLED__ = true`
 * via Playwright's `addInitScript` before navigation, and we wrap with
 * `ReplayDebugItemWrapper` so Playwright can inspect per-item state via
 * `data-replay-*` selectors and `window.__BROWSER_SHELL_REPLAY_DEBUG_ITEMS__`.
 */
function maybeWrapWithDebug(item: AgentEventItem, children: React.ReactNode): React.ReactNode {
  if (!isReplayDebugEnabled()) return children
  return <ReplayDebugItemWrapper item={item}>{children}</ReplayDebugItemWrapper>
}

/**
 * Render a tool/explore item through the rich shared renderers, or
 * `null` if the item isn't either kind. Lets the fallback path use
 * `renderRichItem(item) ?? <SharedAgentItemRenderer ... />` instead of
 * duplicating the kind switch.
 */
function renderRichItem(item: AgentEventItem, options?: SharedToolRenderOptions) {
  if (item.kind === 'tool') {
    return maybeWrapWithDebug(
      item,
      <ToolEventRenderer item={item} nestedInSharedHeading={options?.nestedInSharedHeading} />,
    )
  }
  if (item.kind === 'explore') {
    return maybeWrapWithDebug(
      item,
      <ExploreView items={item.items} optimisticActive={item.optimisticActive} />,
    )
  }
  return null
}

/**
 * Browser-shell-specific assistant item rendering: when the item is plain
 * assistant text AND the active conversation has tab-derived citation
 * sources, hydrate `[src:N]` markers into chips before falling back to
 * the chat-ui markdown pipeline. Returns `null` so the caller falls back
 * to `SharedAgentItemRenderer` when there's nothing to hydrate.
 */
function CitationAwareAssistantSegment({
  item,
}: {
  item: AgentEventItem & { kind: 'assistant' }
}) {
  const sources = useCitationSources()
  return (
    <>
      <CitationAwareAssistantText text={item.text ?? ''} sources={sources} />
      <MemoryCitationsView citation={item.memoryCitation} />
    </>
  )
}

function maybeRenderWithCitations(
  item: AgentEventItem,
): React.ReactNode | null {
  if (item.kind !== 'assistant') return null
  if (item.asyncQuestions?.length) return null
  // Only intercept when there's at least one `[src:N]` marker — otherwise
  // we'd lose the chat-ui markdown formatting for plain replies.
  if (!/\[src:\d+\]/.test(item.text ?? '')) return null
  return maybeWrapWithDebug(item, <CitationAwareAssistantSegment item={item} />)
}

/**
 * Browser shell agent item renderer.
 *
 * Routes `tool` and `explore` items through the shared rich
 * `ToolEventRenderer` / `ExploreView` (same pipeline as the desktop app)
 * so we render specialized cards for read/edit/write/glob/grep/terminal/
 * web/skill/task/mcp tool calls rather than dropping to the generic JSON
 * fallback. `thinking` and `interleaved-explore` go through the streaming
 * shells; the fallback path forwards to `SharedAgentItemRenderer` for any
 * remaining kinds (assistant text, system, error, log).
 *
 * The host wires `ToolHostContext` (streaming flag, MCP approval no-ops,
 * shimmer style) at a higher level via `BrowserShellToolHostProvider`.
 */
function AgentItemRendererImpl({ item, isStreaming }: AgentItemRendererProps) {
  return (
    <SharedStreamingAgentItemRenderer
      item={item}
      isStreaming={isStreaming}
      renderTool={(toolItem, _isToolStreaming, options) => renderRichItem(toolItem, options)}
      renderExplore={(exploreItem) => renderRichItem(exploreItem)}
      renderFallback={(fallbackItem, fallbackIsStreaming) =>
        renderRichItem(fallbackItem)
        ?? maybeRenderWithCitations(fallbackItem)
        ?? maybeWrapWithDebug(
          fallbackItem,
          <SharedAgentItemRenderer item={fallbackItem} isStreaming={fallbackIsStreaming} />,
        )
      }
    />
  )
}

export const AgentItemRenderer = React.memo(
  AgentItemRendererImpl,
  (prev, next) => prev.item === next.item && prev.isStreaming === next.isStreaming,
)
