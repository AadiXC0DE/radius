import type { SentryTelemetryClient } from './sentry-telemetry-adapter-core'

const issueLevels = {
  'submit.ack_timeout': 'warning',
  'submit.start_timeout': 'warning',
  'command.ack_timeout': 'warning',
  'bridge.channel_not_allowed': 'error',
  'bridge.send_failed': 'error',
  'submit.rejected': 'error',
  'host.rejected': 'error',
  'subscription.failed': 'warning',
  'metadata.failed': 'warning',
  'worktree.failed': 'error',
  'stream.hydrate_failed': 'warning',
  'stream.backfill_failed': 'warning',
  'stream.final_backfill_failed': 'warning',
  'stream.sequence_gap': 'warning',
  'stream.flush_delayed': 'warning',
} as const

export type ChatDeliveryStage = keyof typeof issueLevels
  | 'diagnostics.ready' | 'submit.started' | 'submit.retry' | 'submit.accepted'
  | 'host.received' | 'host.accepted' | 'subscription.attached' | 'subscription.released'
  | 'worktree.retry' | 'worktree.settled' | 'page.visibility'
  | 'stream.attached' | 'stream.ended'

// Deliberately excludes prompts, attachments, metadata payloads, paths, URLs,
// and arbitrary exception messages. The allowlist also applies at runtime.
export interface ChatDeliveryContext {
  clientMessageId?: string
  browserTabId?: number
  webContentsId?: number
  conversationId?: string | null
  turnId?: string
  operationId?: string
  operation?: 'question-answer' | 'resubmit' | 'context-recovery'
  channel?: string
  groupId?: string | null
  attempt?: number
  elapsedMs?: number
  afterSeq?: number
  eventCount?: number
  reason?: string
  status?: string
  retrying?: boolean
  pageVisible?: boolean
  active?: boolean
  documentVisible?: boolean
}

const contextKeys: ReadonlyArray<keyof ChatDeliveryContext> = [
  'clientMessageId', 'browserTabId', 'webContentsId', 'conversationId', 'turnId',
  'operationId', 'operation', 'channel', 'groupId', 'attempt', 'elapsedMs', 'afterSeq', 'eventCount',
  'reason', 'status', 'retrying', 'pageVisible', 'active', 'documentVisible',
]

type Reporter = (stage: ChatDeliveryStage, context: ChatDeliveryContext) => void
type Client = Omit<SentryTelemetryClient, 'captureMessage'> & {
  captureMessage?: (message: string, context: {
    level: 'warning' | 'error'
    tags: Record<string, string>
    extra: Record<string, unknown>
    fingerprint: string[]
  }) => unknown
}

let reporter: Reporter | undefined

/** Installed once by renderer Sentry init; service modules stay SDK-independent. */
export function setChatDeliveryReporter(next: Reporter): () => void {
  const previous = reporter
  reporter = next
  return () => { if (reporter === next) reporter = previous }
}

export function recordChatDeliveryDiagnostic(stage: ChatDeliveryStage, context: ChatDeliveryContext = {}): void {
  try {
    reporter?.(stage, {
      ...context,
      ...(typeof document === 'undefined' ? {} : { documentVisible: document.visibilityState !== 'hidden' }),
    })
  } catch {
    // Observability must never interrupt subscription, delivery, or recovery.
  }
}

export function createChatDeliveryReporter(client: Client, now = Date.now): Reporter {
  const reportedAt = new Map<string, number>()
  return (stage, context) => {
    const data: Record<string, string | number | boolean | null> = { component: 'chat-delivery', stage }
    for (const key of contextKeys) {
      const value = context[key]
      if (typeof value === 'string') data[key] = value.slice(0, 160)
      else if (typeof value === 'boolean' || value === null) data[key] = value
      else if (typeof value === 'number' && Number.isFinite(value)) data[key] = value
    }
    const level = issueLevels[stage as keyof typeof issueLevels]
    client.metrics?.count?.('chat.delivery', 1, { attributes: { stage } })
    if (level) {
      const key = `${stage}:${context.channel ?? ''}:${context.clientMessageId ?? context.turnId ?? context.operationId ?? context.webContentsId ?? context.browserTabId ?? ''}`
      const at = now()
      const previous = reportedAt.get(key)
      if (previous !== undefined && at - previous < 60_000) return
      if (reportedAt.size >= 256) {
        const oldest = reportedAt.keys().next().value
        if (oldest !== undefined) reportedAt.delete(oldest)
      }
      reportedAt.set(key, at)
    }
    // Routine visibility changes retain aggregate counts without burying failure timelines.
    if (stage === 'page.visibility') return
    const message = `chat.delivery.${stage}`
    client.addBreadcrumb?.({ category: 'chat-delivery', message, level: level ?? 'info', data })
    if (!level) {
      client.logger?.info?.(message, data)
      return
    }
    if (level === 'error') client.logger?.error?.(message, data)
    else client.logger?.warn?.(message, data)
    client.captureMessage?.(message, {
      level, extra: data, tags: { component: 'chat-delivery', stage,
        ...(typeof data.channel === 'string' ? { channel: data.channel } : {}),
        ...(typeof data.operation === 'string' ? { operation: data.operation } : {}),
      },
      fingerprint: ['chat-delivery', stage],
    })
  }
}
