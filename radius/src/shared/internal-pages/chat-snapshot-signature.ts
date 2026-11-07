import type { ChatPageSnapshot } from './contracts/chat'

// Field separator unlikely to appear in any content value.
const SIGNATURE_FIELD_SEPARATOR = '\u0001'

/**
 * Length/identity fold over a snapshot's messages (childKey `'parts'`) or agent
 * runs (childKey `'items'`). Cheap: O(children) with O(1) per child — a string's
 * `.length` is stored, so even a multi-MB string is free to measure. Captures
 * row count, last id, total child count, and total text length: enough to detect
 * new rows, streaming growth of the last row, and most in-place edits, without
 * ever serializing the payload.
 */
function foldTextLen(
  rows: ReadonlyArray<{
    id?: unknown
    runId?: unknown
    key?: unknown
    parts?: ReadonlyArray<unknown>
    items?: ReadonlyArray<unknown>
  }>,
  childKey: 'parts' | 'items',
): string {
  let children = 0
  let textLen = 0
  for (const row of rows) {
    const list = row?.[childKey]
    if (Array.isArray(list)) {
      children += list.length
      for (const child of list) {
        const text = (child as { text?: unknown } | null)?.text
        if (typeof text === 'string') textLen += text.length
      }
    }
  }
  const last = rows.length > 0 ? rows[rows.length - 1] : undefined
  // ChatMessage rows carry `id`; AgentRunEntry has no `id` (only `runId`/`key`),
  // so fall back across both — otherwise the last-row identity guard is dead for
  // agent runs and a same-shape run swap could dedup-skip.
  const lastIdValue = last?.id ?? last?.runId ?? last?.key
  const lastId = typeof lastIdValue === 'string' ? lastIdValue : ''
  return `${rows.length}:${lastId}:${children}:${textLen}`
}

/**
 * Cheap, content-complete signature over everything the chat surface renders
 * from a `ChatPageSnapshot`. Pure scalar reads + one O(parts) fold — it never
 * serializes the payload.
 *
 * Used by the host→page bridge to skip re-sending a `chat:snapshot` whose
 * rendered content is identical to the one already delivered for a conversation.
 * The host re-runs `sendChatSnapshot` many times for a single page load (the
 * ready/hydrate cascade) and on streaming session ticks; each send serializes
 * the whole transcript into a JS source string in the host renderer, and that
 * byte-identical burst is what exhausted the renderer's V8 heap and crash-looped
 * the window.
 *
 * Bias is intentionally toward a FINER signature: a missed field merely fails to
 * skip (no regression — same as today), whereas wrongly skipping a real change
 * would render a stale page. So every field the page reads is covered: route,
 * session (streaming/favicon/error/turn + messages & runs content), composer,
 * surface git/project, context, and runtime.
 */
export function computeChatSnapshotSignature(payload: ChatPageSnapshot): string {
  const s = payload.session
  const g = payload.surface?.git
  return [
    payload.route?.chatId ?? '',
    payload.route?.exists ? 1 : 0,
    payload.route?.label ?? '',
    s?.isStreaming ? 1 : 0,
    s?.faviconStatus ?? '',
    s?.errorMessage ?? '',
    s?.activeTurnId ?? '',
    s?.activeTurnIndex ?? '',
    s?.lastTurnEnd ? `${s.lastTurnEnd.ok ? 1 : 0}|${s.lastTurnEnd.message ?? ''}` : '',
    foldTextLen((s?.messages ?? []) as ReadonlyArray<{ id?: unknown; parts?: ReadonlyArray<unknown> }>, 'parts'),
    (s?.messages ?? []).map((message) => {
      const layout = message.metadata?.restoredTurnLayout as { revision?: string } | undefined
      return layout?.revision ? `${message.id}:${layout.revision}` : ''
    }).join(','),
    foldTextLen(
      (s?.agentRuns ?? []) as ReadonlyArray<{ runId?: unknown; key?: unknown; items?: ReadonlyArray<unknown> }>,
      'items',
    ),
    payload.composer?.draft?.length ?? 0,
    // pendingSeed drives a one-shot auto-submit on the page (main.tsx reads
    // prompt/htmlContent/mentionContexts/imageAttachments). A bare presence bit
    // would dedup-skip a second, different seed sent for the same conversation,
    // so its prompt would never be delivered. Fold the seed's submit identity —
    // the prompt is short, so include it in full; htmlContent by length.
    payload.composer?.pendingSeed
      ? `${payload.composer.pendingSeed.prompt}~${(payload.composer.pendingSeed.htmlContent ?? '').length}~${payload.composer.pendingSeed.mentionContexts?.length ?? 0}~${payload.composer.pendingSeed.imageAttachments?.length ?? 0}`
      : '',
    // Host-owned queue projection: chips render id/text/steer state/attachment
    // counts from here. The ready path used to clear the dedupe entry on every
    // queue refresh, which hid that this field was never covered; a queued,
    // drained, failed-steer or edited entry must invalidate the signature.
    (payload.composer?.queuedMessages ?? [])
      .map((entry) => [
        entry.id,
        entry.text?.length ?? 0,
        entry.inputText?.length ?? 0,
        entry.html?.length ?? 0,
        entry.steerError ?? '',
        entry.steerBlockedReason ?? '',
        entry.imageAttachments?.length ?? 0,
        entry.quoteAttachments?.length ?? 0,
        entry.mentionContexts?.length ?? 0,
        entry.runtime ? `${entry.runtime.provider ?? ''}/${entry.runtime.model ?? ''}` : '',
      ].join('~'))
      .join(','),
    payload.surface?.project?.projectPath ?? '',
    g?.currentBranch ?? '',
    g?.status ?? '',
    Array.isArray(g?.branches) ? g.branches.length : 0,
    payload.context?.identity?.sessionId ?? '',
    // @-mention tab list (main.tsx renders `tab.title || tab.url`): open/close/
    // switch and per-tab navigation all change what the composer renders, and
    // these vary independently of the transcript. Unlike the multi-MB transcript
    // text, tab titles/urls/favicons are bounded, so fold them in FULL — a title,
    // navigation, or favicon-only change must still invalidate the signature.
    // The `len:value` prefix pins field boundaries so crafted values cannot alias.
    // currentBrowserTab is always a member of openBrowserTabs, so its tabId (the
    // active-selection signal) is all that's needed here; its title/url ride the
    // list fold below.
    payload.context?.currentBrowserTab?.tabId ?? '',
    (payload.context?.openBrowserTabs ?? [])
      .map(
        (tab) =>
          `${tab.tabId}~${tab.browserTabId ?? ''}~${(tab.title ?? '').length}:${tab.title ?? ''}~${(tab.url ?? '').length}:${tab.url ?? ''}~${(tab.favicon ?? '').length}:${tab.favicon ?? ''}`,
      )
      .join(','),
    // Runtime drives the plan/agent, intelligence, speed, execution-mode and
    // permission-mode selectors — each handler patches ONLY its sub-field, so
    // folding to provider|model alone would dedup-skip those changes (stale,
    // reverting controls). Cover every rendered sub-field.
    payload.runtime
      ? [
          payload.runtime.provider ?? '',
          payload.runtime.model ?? '',
          payload.runtime.intelligenceLevel ?? '',
          payload.runtime.speed ?? '',
          payload.runtime.agentExecutionMode ?? '',
          payload.runtime.chatMode ?? '',
          payload.runtime.permissionMode ?? '',
        ].join('|')
      : '',
    // Conversation metadata (label + timestamps) feeds the plan-reply card; a
    // bare presence bit would dedup-skip a label/lastUsedAt change.
    payload.conversation
      ? `${payload.conversation.label}|${payload.conversation.createdAt}|${payload.conversation.lastUsedAt}|${payload.conversation.lastMessageAt ?? ''}`
      : '',
  ].join(SIGNATURE_FIELD_SEPARATOR)
}
