import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { recordMemoryTccRun } from '../observability/tcc/memory-runs.ts'
import {
  getPiAuthPath,
  migrateLegacyPiAgentConfigIfNeeded,
  PI_OPENAI_CODEX_PROVIDER_ID,
  refreshPiOAuthProviderAuth,
} from '../pi/pi-auth.ts'
import {
  SOL_MEMORY_MAX_ROLLOUT_AGE_DAYS,
  SOL_MEMORY_MAX_ROLLOUTS_PER_STARTUP,
  SOL_MEMORY_MAX_UNUSED_DAYS,
  SOL_MEMORY_MIN_ROLLOUT_IDLE_HOURS,
  SOL_MEMORY_MIN_RATE_LIMIT_REMAINING_PERCENT,
  SOL_MEMORY_STAGE_ONE_CONCURRENCY,
  SOL_MEMORY_STAGE_ONE_LEASE_SECONDS,
  SOL_MEMORY_STAGE_ONE_PRUNE_BATCH_SIZE,
  SOL_MEMORY_STAGE_ONE_RETRY_DELAY_SECONDS,
  SOL_MEMORY_STAGE_ONE_THREAD_SCAN_LIMIT,
  SOL_MEMORY_STAGE_ONE_MODEL,
  solMemoryRolloutsRoot,
} from './memory-config.ts'
import {
  buildStageOneInputMessage,
  buildStageOneSystemPrompt,
  stageOneOutputSchema,
} from './memory-prompts.ts'
import type { MemoryThreadRecord, SolMemoryStore, Stage1JobClaim } from './memory-sqlite.ts'
import { writeUtf8FileSync } from '../encoding/safe-utf8.ts'

const OPENAI_CODEX_BASE_URL = 'https://chatgpt.com/backend-api'

interface CodexCredential {
  accessToken: string
  accountId: string
}

interface StageOneOutput {
  raw_memory: string
  rollout_summary: string
  rollout_slug: string | null
}

interface StageOneStats {
  claimed: number
  succeededWithOutput: number
  succeededNoOutput: number
  failed: number
  skippedRateLimit: boolean
}

interface StageOneTraceContext {
  thread: MemoryThreadRecord
  rolloutPath: string
}

interface RateLimitWindowSnapshot {
  used_percent?: unknown
}

interface RateLimitStatusDetails {
  allowed?: unknown
  limit_reached?: unknown
  primary_window?: RateLimitWindowSnapshot | null
  secondary_window?: RateLimitWindowSnapshot | null
}

interface AdditionalRateLimitDetails {
  metered_feature?: unknown
  limit_name?: unknown
  rate_limit?: RateLimitStatusDetails | null
}

interface RateLimitStatusPayload {
  rate_limit?: RateLimitStatusDetails | null
  additional_rate_limits?: AdditionalRateLimitDetails[] | null
  rate_limit_reached_type?: unknown
}

function safeJsonRead<T = unknown>(filePath: string): T | null {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = String(token).split('.')[1]
    if (!part) return null
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function openAICodexAccountId(token: string, credential: Record<string, unknown> | null): string {
  if (credential && typeof credential.accountId === 'string' && credential.accountId) {
    return credential.accountId
  }
  const payload = decodeJwtPayload(token)
  const auth = payload && (payload['https://api.openai.com/auth'] as Record<string, unknown> | undefined)
  return auth && typeof auth === 'object' && typeof auth.chatgpt_account_id === 'string'
    ? auth.chatgpt_account_id
    : ''
}

export function readSolOpenAICodexCredential(): CodexCredential | null {
  migrateLegacyPiAgentConfigIfNeeded()
  const auth = safeJsonRead<Record<string, unknown>>(getPiAuthPath())
  const credential = auth && typeof auth === 'object'
    ? auth[PI_OPENAI_CODEX_PROVIDER_ID] as Record<string, unknown> | undefined
    : undefined
  if (!credential || typeof credential !== 'object') return null
  if (credential.type === 'oauth' && typeof credential.access === 'string' && credential.access) {
    const accountId = openAICodexAccountId(credential.access, credential)
    if (!accountId) return null
    return { accessToken: credential.access, accountId }
  }
  return null
}

function resolveCodexResponsesUrl(baseUrl: string | undefined): string {
  const raw = typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : OPENAI_CODEX_BASE_URL
  const normalized = raw.replace(/\/+$/, '')
  if (normalized.endsWith('/codex/responses')) return normalized
  if (normalized.endsWith('/codex')) return normalized + '/responses'
  return normalized + '/codex/responses'
}

function resolveCodexUsageUrl(baseUrl: string | undefined): string {
  const raw = typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : OPENAI_CODEX_BASE_URL
  const normalized = raw.replace(/\/+$/, '')
  if (normalized.endsWith('/wham/usage')) return normalized
  if (normalized.endsWith('/backend-api')) return normalized + '/wham/usage'
  if (normalized.startsWith('https://chatgpt.com') || normalized.startsWith('https://chat.openai.com')) {
    return normalized + '/backend-api/wham/usage'
  }
  return normalized + '/api/codex/usage'
}

function redactSecrets(value: string): string {
  return value
    .replace(/(sk-[A-Za-z0-9_-]{16,})/g, '[REDACTED_SECRET]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED_SECRET]')
    .replace(/((?:api[_-]?key|token|password|secret)["'\s:=]+)[^"'\s,}]+/gi, '$1[REDACTED_SECRET]')
}

function matchesMarkedFragment(text: string, startMarker: string, endMarker: string): boolean {
  const trimmedStart = text.trimStart()
  const starts = trimmedStart.slice(0, startMarker.length).toLowerCase() === startMarker.toLowerCase()
  const trimmedEnd = text.trimEnd()
  const ends = trimmedEnd.slice(Math.max(0, trimmedEnd.length - endMarker.length)).toLowerCase() === endMarker.toLowerCase()
  return starts && ends
}

function isExcludedContextText(text: string): boolean {
  return matchesMarkedFragment(text, '# AGENTS.md instructions for ', '</INSTRUCTIONS>') ||
    matchesMarkedFragment(text, '<skill>', '</skill>')
}

function isDataUrlAttachmentPart(item: Record<string, unknown>): boolean {
  return (
    (typeof item.dataUrl === 'string' && item.dataUrl.startsWith('data:')) ||
    (typeof item.url === 'string' && item.url.startsWith('data:'))
  )
}

export function sanitizeMessageForMemoryExtraction(raw: string, role: string | null): unknown | null {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  const effectiveRole = typeof parsed.role === 'string' ? parsed.role : role
  if (effectiveRole === 'system' || effectiveRole === 'developer') return null

  const copy: Record<string, unknown> = { ...parsed, role: effectiveRole }
  if (Array.isArray(copy.parts)) {
    const parts = copy.parts
      .map((part) => {
        if (!part || typeof part !== 'object') return null
        const item = part as Record<string, unknown>
        if (typeof item.text === 'string') {
          if (isExcludedContextText(item.text)) return null
          return { ...item, text: redactSecrets(item.text) }
        }
        if (item.type === 'data-normalizedAgentEvent' && item.data && typeof item.data === 'object') {
          const data = item.data as Record<string, unknown>
          if (data.type === 'thinking' || data.type === 'context' || data.type === 'assistant') return null
          const sanitizedData = JSON.parse(redactSecrets(JSON.stringify(data))) as Record<string, unknown>
          delete sanitizedData.raw
          delete sanitizedData.__adapter
          return { ...item, data: sanitizedData }
        }
        if (isDataUrlAttachmentPart(item)) {
          return {
            type: item.type ?? 'file',
            mime: item.mime ?? item.mimeType ?? 'application/octet-stream',
            filename: item.filename ?? item.originalName ?? 'attachment',
            omitted: 'binary attachment omitted from memory extraction',
          }
        }
        return item
      })
      .filter(Boolean)
    if (parts.length === 0 && effectiveRole === 'user') return null
    copy.parts = parts
  }
  return copy
}

function serializeFilteredMessages(store: SolMemoryStore, thread: MemoryThreadRecord): string {
  const messages = store.loadThreadMessages(thread)
  const filtered = messages
    .map((message) => sanitizeMessageForMemoryExtraction(message.messageJson, message.role))
    .filter((message): message is unknown => message !== null)
  return redactSecrets(JSON.stringify(filtered))
}

function slugPart(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || 'chat'
}

function exportRolloutSnapshot(thread: MemoryThreadRecord, serialized: string): string {
  const root = solMemoryRolloutsRoot()
  if (!existsSync(root)) mkdirSync(root, { recursive: true })
  const digest = createHash('sha256')
    .update(thread.threadId)
    .update(':')
    .update(String(thread.updatedAtMs))
    .digest('hex')
    .slice(0, 12)
  const date = new Date(thread.updatedAtMs).toISOString().replace(/[:.]/g, '-')
  const filePath = path.join(root, `${date}-${digest}-${slugPart(thread.sessionId)}.jsonl`)
  if (!existsSync(filePath)) {
    const line = JSON.stringify({
      type: 'sol_chat_memory_snapshot',
      thread_id: thread.threadId,
      scope_id: thread.scopeId,
      session_id: thread.sessionId,
      persistence_root_path: thread.persistenceRootPath,
      updated_at: new Date(thread.updatedAtMs).toISOString(),
      response_items: JSON.parse(serialized),
    })
    writeUtf8FileSync(filePath, line + '\n')
  }
  return filePath
}

function stageOneRequestBody(input: string): Record<string, unknown> {
  return {
    model: SOL_MEMORY_STAGE_ONE_MODEL,
    store: false,
    stream: true,
    instructions: buildStageOneSystemPrompt(),
    reasoning: { effort: 'low' },
    tools: [],
    tool_choice: 'none',
    text: {
      format: {
        type: 'json_schema',
        name: 'sol_memory_stage_one',
        strict: true,
        schema: stageOneOutputSchema(),
      },
    },
    input: [
      {
        role: 'user',
        content: [{ type: 'input_text', text: input }],
      },
    ],
  }
}

function extractSseDataBlocks(text: string): string[] {
  const blocks: string[] = []
  for (const chunk of text.split('\n\n')) {
    const data = chunk
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n')
      .trim()
    if (data && data !== '[DONE]') blocks.push(data)
  }
  return blocks
}

function outputTextFromResponse(response: Record<string, unknown>): string {
  const output = Array.isArray(response.output) ? response.output : []
  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    const content = Array.isArray((item as { content?: unknown }).content)
      ? (item as { content: unknown[] }).content
      : []
    for (const contentItem of content) {
      if (!contentItem || typeof contentItem !== 'object') continue
      const typed = contentItem as { type?: unknown; text?: unknown }
      if ((typed.type === 'output_text' || typed.type === 'text') && typeof typed.text === 'string') {
        return typed.text
      }
    }
  }
  return ''
}

function parseResponsesOutput(text: string, contentType: string): string {
  if (contentType.includes('application/json')) {
    const parsed = JSON.parse(text) as Record<string, unknown>
    return outputTextFromResponse(parsed)
  }

  let deltaText = ''
  let completedText = ''
  for (const block of extractSseDataBlocks(text)) {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(block) as Record<string, unknown>
    } catch {
      continue
    }
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
      deltaText += event.delta
    }
    if (event.type === 'response.output_text.done' && typeof event.text === 'string') {
      completedText = event.text
    }
    if (event.type === 'response.completed' && event.response && typeof event.response === 'object') {
      completedText = outputTextFromResponse(event.response as Record<string, unknown>) || completedText
    }
  }
  return completedText || deltaText
}

function parseStageOneOutput(raw: string): StageOneOutput {
  const parsed = JSON.parse(raw) as Partial<StageOneOutput>
  if (
    typeof parsed.raw_memory !== 'string' ||
    typeof parsed.rollout_summary !== 'string' ||
    !(typeof parsed.rollout_slug === 'string' || parsed.rollout_slug === null)
  ) {
    throw new Error('Stage 1 response did not match the expected memory schema.')
  }
  return {
    raw_memory: redactSecrets(parsed.raw_memory.trim()),
    rollout_summary: redactSecrets(parsed.rollout_summary.trim()),
    rollout_slug: typeof parsed.rollout_slug === 'string' ? redactSecrets(parsed.rollout_slug.trim()) : null,
  }
}

async function sendStageOneRequest(input: string, credential: CodexCredential): Promise<Response> {
  return fetch(resolveCodexResponsesUrl(undefined), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${credential.accessToken}`,
      'chatgpt-account-id': credential.accountId,
      originator: 'pi',
      'User-Agent': 'pi (sol browser memory)',
      'OpenAI-Beta': 'responses=experimental',
      accept: 'text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify(stageOneRequestBody(input)),
  })
}

function windowAllowsStartup(window: RateLimitWindowSnapshot | null | undefined, maxUsedPercent: number): boolean {
  if (!window) return true
  const usedPercent = typeof window.used_percent === 'number' ? window.used_percent : Number(window.used_percent)
  return !Number.isFinite(usedPercent) || usedPercent <= maxUsedPercent
}

function detailsAllowStartup(details: RateLimitStatusDetails | null | undefined, maxUsedPercent: number): boolean {
  if (!details) return true
  if (details.limit_reached === true || details.allowed === false) return false
  return windowAllowsStartup(details.primary_window, maxUsedPercent) &&
    windowAllowsStartup(details.secondary_window, maxUsedPercent)
}

export function rateLimitPayloadAllowsMemoryStartup(
  payload: RateLimitStatusPayload,
  minRemainingPercent = SOL_MEMORY_MIN_RATE_LIMIT_REMAINING_PERCENT,
): boolean {
  if (payload.rate_limit_reached_type != null) return false
  const maxUsedPercent = 100 - Math.max(0, Math.min(100, minRemainingPercent))
  const additional = Array.isArray(payload.additional_rate_limits) ? payload.additional_rate_limits : []
  const preferredAdditional = additional.find((entry) => entry?.metered_feature === 'codex') ?? additional[0]
  const selectedDetails = preferredAdditional?.rate_limit ?? payload.rate_limit
  return detailsAllowStartup(selectedDetails, maxUsedPercent)
}

async function fetchCodexUsage(credential: CodexCredential): Promise<Response> {
  return fetch(resolveCodexUsageUrl(undefined), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${credential.accessToken}`,
      'ChatGPT-Account-Id': credential.accountId,
      originator: 'pi',
      'User-Agent': 'pi (sol browser memory)',
      accept: 'application/json',
    },
  })
}

async function solCodexRateLimitsAllowMemoryStartup(): Promise<boolean> {
  const credential = readSolOpenAICodexCredential()
  if (!credential) return false
  try {
    let response = await fetchCodexUsage(credential)
    if (response.status === 401 || response.status === 403) {
      const refreshed = await refreshPiOAuthProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID).catch(() => false)
      const refreshedCredential = refreshed ? readSolOpenAICodexCredential() : null
      if (refreshedCredential) {
        response = await fetchCodexUsage(refreshedCredential)
      }
    }
    if (!response.ok) {
      console.warn('[sol-memory] failed to fetch Codex rate limits:', response.status)
      return true
    }
    const payload = await response.json() as RateLimitStatusPayload
    const allowed = rateLimitPayloadAllowsMemoryStartup(
      payload,
      SOL_MEMORY_MIN_RATE_LIMIT_REMAINING_PERCENT,
    )
    if (!allowed) {
      console.info('[sol-memory] skipping startup because Codex rate limits are below the configured threshold')
    }
    return allowed
  } catch (error) {
    console.warn('[sol-memory] failed to check Codex rate limits:', error instanceof Error ? error.message : String(error))
    return true
  }
}

function bytesLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function stageOneTraceSessionId(thread: MemoryThreadRecord): string {
  return `memory-stage-one:${thread.threadId}`
}

function stageOneRuntimeModelId(): string {
  return `${PI_OPENAI_CODEX_PROVIDER_ID}/${SOL_MEMORY_STAGE_ONE_MODEL}`
}

async function callStageOneModel(
  input: string,
  traceContext?: StageOneTraceContext,
): Promise<StageOneOutput> {
  const credential = readSolOpenAICodexCredential()
  if (!credential) {
    throw new Error('No OpenAI Codex OAuth credential is available for Sol memories.')
  }

  const startTime = new Date()
  const requestBodyJson = JSON.stringify(stageOneRequestBody(input))
  let response: Response | null = null
  let responseBody = ''
  let contentType = ''
  let refreshedAuth = false
  let traceQueued = false

  const queueTrace = (options: {
    statusCode: number
    responseText: string
    statusMessage?: string
    metadata?: Record<string, unknown>
  }): void => {
    if (!traceContext) return
    traceQueued = true
    void recordMemoryTccRun({
      phase: 'stage_one',
      sessionId: stageOneTraceSessionId(traceContext.thread),
      systemPrompt: buildStageOneSystemPrompt(),
      userPrompt: input,
      response: options.responseText,
      stepPrompt: requestBodyJson,
      stepResponse: options.responseText,
      startTime,
      endTime: new Date(),
      statusCode: options.statusCode,
      ...(options.statusMessage ? { statusMessage: options.statusMessage } : {}),
      selectedModel: {
        provider: PI_OPENAI_CODEX_PROVIDER_ID,
        modelId: SOL_MEMORY_STAGE_ONE_MODEL,
        runtimeModelId: stageOneRuntimeModelId(),
      },
      runtimeSettings: {
        purpose: 'memory-stage-one',
        intelligenceLevel: 'low',
        speed: 'background',
        chatMode: 'agent',
      },
      metadata: {
        threadId: traceContext.thread.threadId,
        chatSessionId: traceContext.thread.sessionId,
        scopeId: traceContext.thread.scopeId,
        persistenceRootPath: traceContext.thread.persistenceRootPath,
        rolloutPath: traceContext.rolloutPath,
        httpStatus: response?.status,
        contentType,
        requestBytes: bytesLength(requestBodyJson),
        responseBytes: bytesLength(responseBody),
        authRefreshed: refreshedAuth,
        ...options.metadata,
      },
    })
  }

  try {
    response = await sendStageOneRequest(input, credential)
    if (response.status === 401 || response.status === 403) {
      const refreshed = await refreshPiOAuthProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID).catch(() => false)
      const refreshedCredential = refreshed ? readSolOpenAICodexCredential() : null
      if (refreshedCredential) {
        refreshedAuth = true
        response = await sendStageOneRequest(input, refreshedCredential)
      }
    }
    responseBody = await response.text()
    contentType = response.headers.get('content-type') ?? ''
    if (!response.ok) {
      const statusMessage = `Stage 1 Responses request failed (${response.status})`
      queueTrace({
        statusCode: 2,
        statusMessage,
        responseText: redactSecrets(responseBody),
        metadata: { outputKind: 'http_error' },
      })
      throw new Error(`${statusMessage}: ${responseBody.slice(0, 1000)}`)
    }
    const outputText = parseResponsesOutput(responseBody, contentType)
    if (!outputText.trim()) {
      queueTrace({
        statusCode: 0,
        responseText: '',
        metadata: { outputKind: 'no_output' },
      })
      return { raw_memory: '', rollout_summary: '', rollout_slug: '' }
    }
    try {
      const output = parseStageOneOutput(outputText)
      queueTrace({
        statusCode: 0,
        responseText: JSON.stringify(output),
        metadata: { outputKind: 'memory_output' },
      })
      return output
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      queueTrace({
        statusCode: 2,
        statusMessage: message,
        responseText: redactSecrets(outputText),
        metadata: { outputKind: 'invalid_schema' },
      })
      throw error
    }
  } catch (error) {
    if (!traceQueued) {
      const message = error instanceof Error ? error.message : String(error)
      queueTrace({
        statusCode: 2,
        statusMessage: message,
        responseText: redactSecrets(responseBody || message),
        metadata: { outputKind: 'request_error' },
      })
    }
    throw error
  }
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items]
  const workers = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift()
      if (!item) return
      await task(item)
    }
  })
  await Promise.all(workers)
}

async function runClaim(store: SolMemoryStore, claim: Stage1JobClaim): Promise<'output' | 'no_output' | 'failed'> {
  try {
    const serialized = serializeFilteredMessages(store, claim.thread)
    const rolloutPath = exportRolloutSnapshot(claim.thread, serialized)
    const input = buildStageOneInputMessage({
      rolloutPath,
      rolloutCwd: claim.thread.persistenceRootPath || homedir(),
      rolloutContents: serialized,
    })
    const output = await callStageOneModel(input, {
      thread: claim.thread,
      rolloutPath,
    })
    if (!output.raw_memory || !output.rollout_summary) {
      store.markStage1JobSucceededNoOutput(claim.thread.threadId, claim.ownershipToken)
      return 'no_output'
    }
    store.markStage1JobSucceeded({
      thread: claim.thread,
      ownershipToken: claim.ownershipToken,
      rolloutPath,
      rawMemory: output.raw_memory,
      rolloutSummary: output.rollout_summary,
      rolloutSlug: output.rollout_slug,
      cwd: claim.thread.persistenceRootPath || homedir(),
    })
    return 'output'
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    store.markStage1JobFailed(
      claim.thread.threadId,
      claim.ownershipToken,
      message,
      SOL_MEMORY_STAGE_ONE_RETRY_DELAY_SECONDS,
    )
    return 'failed'
  }
}

export async function runSolMemoryStageOne(
  store: SolMemoryStore,
  options: { currentThreadId?: string | null } = {},
): Promise<StageOneStats> {
  const stats: StageOneStats = {
    claimed: 0,
    succeededWithOutput: 0,
    succeededNoOutput: 0,
    failed: 0,
    skippedRateLimit: false,
  }
  store.pruneStage1OutputsForRetention(
    SOL_MEMORY_MAX_UNUSED_DAYS,
    SOL_MEMORY_STAGE_ONE_PRUNE_BATCH_SIZE,
  )
  if (!await solCodexRateLimitsAllowMemoryStartup()) {
    stats.skippedRateLimit = true
    return stats
  }
  const claims = store.claimStage1JobsForStartup({
    currentThreadId: options.currentThreadId ?? null,
    scanLimit: SOL_MEMORY_STAGE_ONE_THREAD_SCAN_LIMIT,
    maxClaimed: SOL_MEMORY_MAX_ROLLOUTS_PER_STARTUP,
    maxAgeDays: SOL_MEMORY_MAX_ROLLOUT_AGE_DAYS,
    minIdleHours: SOL_MEMORY_MIN_ROLLOUT_IDLE_HOURS,
    leaseSeconds: SOL_MEMORY_STAGE_ONE_LEASE_SECONDS,
  })
  stats.claimed = claims.length
  await runPool(claims, SOL_MEMORY_STAGE_ONE_CONCURRENCY, async (claim) => {
    const result = await runClaim(store, claim)
    if (result === 'output') stats.succeededWithOutput += 1
    else if (result === 'no_output') stats.succeededNoOutput += 1
    else stats.failed += 1
  })
  return stats
}
