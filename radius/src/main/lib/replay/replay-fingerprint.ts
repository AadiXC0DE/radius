// Per-provider request fingerprinting.
//
// A fingerprint is a stable hash over the *intent* of a request — the
// fields that actually drive the LLM's response. We strip volatile
// fields (cwd, run-ids, timestamps, browser-shell-injected identity
// strings) before hashing so re-running the same scenario produces
// the same fingerprints across machines.
//
// The endpoint detection lives here too: given a Node IncomingMessage
// URL we map it to (provider, kind), where kind tells the canonicalizer
// which fields to keep.

import { createHash } from 'node:crypto'

import type { ReplayProvider } from '@shared/replay/contracts'

export type RequestKind =
  | 'openai-chat-completions'
  | 'openai-responses'
  | 'openai-embeddings'
  | 'openai-other'
  | 'anthropic-messages'
  | 'anthropic-count-tokens'
  | 'anthropic-other'
  | 'unknown'

export interface ParsedEndpoint {
  provider: ReplayProvider | null
  kind: RequestKind
  /** Path relative to the provider root (e.g. /v1/messages). */
  endpoint: string
}

/**
 * Decides how to route an incoming proxy URL.
 *
 *   /openai/v1/chat/completions       -> openai chat completions
 *   /openai/v1/responses              -> openai responses (Codex)
 *   /openai/v1/embeddings             -> openai embeddings
 *   /anthropic/v1/messages            -> anthropic messages
 *   /anthropic/v1/messages/count_tokens -> anthropic counts
 */
export function classifyEndpoint(rawUrl: string): ParsedEndpoint {
  const path = rawUrl.split('?')[0]
  const segments = path.split('/').filter(Boolean)
  if (segments.length === 0) return { provider: null, kind: 'unknown', endpoint: path }

  const head = segments[0]
  const rest = `/${segments.slice(1).join('/')}`
  if (head === 'openai') {
    if (rest === '/v1/chat/completions') return { provider: 'openai', kind: 'openai-chat-completions', endpoint: rest }
    if (rest === '/v1/responses' || rest.startsWith('/v1/responses/')) {
      return { provider: 'openai', kind: 'openai-responses', endpoint: rest }
    }
    if (rest === '/v1/embeddings') return { provider: 'openai', kind: 'openai-embeddings', endpoint: rest }
    return { provider: 'openai', kind: 'openai-other', endpoint: rest }
  }
  if (head === 'anthropic') {
    if (rest === '/v1/messages') return { provider: 'anthropic', kind: 'anthropic-messages', endpoint: rest }
    if (rest === '/v1/messages/count_tokens') return { provider: 'anthropic', kind: 'anthropic-count-tokens', endpoint: rest }
    return { provider: 'anthropic', kind: 'anthropic-other', endpoint: rest }
  }
  return { provider: null, kind: 'unknown', endpoint: path }
}

/** Stable canonicalizer + hasher. The exact body shape varies by kind. */
export function fingerprintRequest(kind: RequestKind, body: Buffer): string {
  let canonical: unknown
  try {
    const parsed = JSON.parse(body.toString('utf-8')) as Record<string, unknown>
    canonical = canonicalizeBody(kind, parsed)
  } catch {
    canonical = { __nonjson: body.toString('base64') }
  }
  const json = stableStringify(canonical)
  return createHash('sha256').update(json).digest('hex').slice(0, 32)
}

export interface WebSocketFingerprintFrame {
  opcode: 'text' | 'binary'
  b64: string
}

export function fingerprintWebSocketFrames(kind: RequestKind, frames: WebSocketFingerprintFrame[]): string {
  const canonicalFrames = frames.map((frame) => canonicalizeWebSocketFrame(kind, frame))
  const json = stableStringify({ transport: 'websocket', kind, frames: canonicalFrames })
  return createHash('sha256').update(json).digest('hex').slice(0, 32)
}

function canonicalizeBody(kind: RequestKind, body: Record<string, unknown>): unknown {
  switch (kind) {
    case 'openai-chat-completions':
      return canonicalizeOpenAIChat(body)
    case 'openai-responses':
      return canonicalizeOpenAIResponses(body)
    case 'openai-embeddings':
      return canonicalizeOpenAIEmbeddings(body)
    case 'anthropic-messages':
      return canonicalizeAnthropicMessages(body)
    case 'anthropic-count-tokens':
      return canonicalizeAnthropicCount(body)
    default:
      return canonicalizeGeneric(body)
  }
}

function canonicalizeWebSocketFrame(kind: RequestKind, frame: WebSocketFingerprintFrame): unknown {
  const bytes = Buffer.from(frame.b64, 'base64')
  if (frame.opcode === 'binary') {
    return { opcode: 'binary', b64: frame.b64 }
  }

  const text = bytes.toString('utf-8')
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    return canonicalizeWebSocketJson(kind, parsed)
  } catch {
    return { opcode: 'text', text: scrubText(text) }
  }
}

function canonicalizeWebSocketJson(kind: RequestKind, body: Record<string, unknown>): unknown {
  const maybeResponse = body.response
  if (
    kind === 'openai-responses'
    && body.type === 'response.create'
    && typeof maybeResponse === 'object'
    && maybeResponse !== null
  ) {
    return {
      type: 'response.create',
      response: canonicalizeOpenAIResponses(maybeResponse as Record<string, unknown>),
    }
  }

  if (kind === 'openai-responses' && looksLikeOpenAIResponsesBody(body)) {
    return canonicalizeOpenAIResponses(body)
  }

  return scrubGeneric(body)
}

function looksLikeOpenAIResponsesBody(body: Record<string, unknown>): boolean {
  return 'model' in body && ('input' in body || 'instructions' in body || 'tools' in body)
}

function canonicalizeOpenAIChat(body: Record<string, unknown>): unknown {
  return {
    kind: 'openai-chat-completions',
    model: body.model,
    messages: scrubMessages(body.messages),
    tools: body.tools,
    tool_choice: body.tool_choice,
    response_format: body.response_format,
    temperature: body.temperature ?? null,
    top_p: body.top_p ?? null,
  }
}

function canonicalizeOpenAIResponses(body: Record<string, unknown>): unknown {
  // The Codex CLI uses the OpenAI Responses API; we strip
  // `previous_response_id` and `metadata` (run ids, cwd) so a re-run
  // doesn't break the fingerprint.
  return {
    kind: 'openai-responses',
    model: body.model,
    input: scrubMessages(body.input),
    instructions: scrubText(body.instructions),
    tools: body.tools,
    tool_choice: body.tool_choice,
    text: body.text,
    parallel_tool_calls: body.parallel_tool_calls ?? null,
  }
}

function canonicalizeOpenAIEmbeddings(body: Record<string, unknown>): unknown {
  return {
    kind: 'openai-embeddings',
    model: body.model,
    input: body.input,
  }
}

function canonicalizeAnthropicMessages(body: Record<string, unknown>): unknown {
  return {
    kind: 'anthropic-messages',
    model: body.model,
    system: scrubSystem(body.system),
    messages: scrubMessages(body.messages),
    tools: body.tools,
    tool_choice: body.tool_choice,
    max_tokens: body.max_tokens ?? null,
    temperature: body.temperature ?? null,
    top_p: body.top_p ?? null,
    thinking: body.thinking,
  }
}

function canonicalizeAnthropicCount(body: Record<string, unknown>): unknown {
  return {
    kind: 'anthropic-count-tokens',
    model: body.model,
    system: scrubSystem(body.system),
    messages: scrubMessages(body.messages),
    tools: body.tools,
  }
}

function canonicalizeGeneric(body: Record<string, unknown>): unknown {
  return scrubGeneric(body)
}

function scrubGeneric(input: unknown): unknown {
  if (typeof input === 'string') return scrubText(input)
  if (Array.isArray(input)) return input.map((item) => scrubGeneric(item))
  if (typeof input !== 'object' || input === null) return input
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    out[key] = scrubGeneric(value)
  }
  return out
}

function scrubMessages(input: unknown): unknown {
  if (!Array.isArray(input)) return input
  return input.map((msg) => {
    if (typeof msg !== 'object' || msg === null) return msg
    const m = { ...(msg as Record<string, unknown>) }
    if (typeof m.content === 'string') {
      m.content = scrubText(m.content)
    } else if (Array.isArray(m.content)) {
      m.content = m.content.map((part) => {
        if (typeof part !== 'object' || part === null) return part
        const p = { ...(part as Record<string, unknown>) }
        if (typeof p.text === 'string') p.text = scrubText(p.text)
        return p
      })
    }
    return m
  })
}

function scrubSystem(input: unknown): unknown {
  if (typeof input === 'string') return scrubText(input)
  if (Array.isArray(input)) {
    return input.map((part) => {
      if (typeof part !== 'object' || part === null) return part
      const p = { ...(part as Record<string, unknown>) }
      if (typeof p.text === 'string') p.text = scrubText(p.text)
      return p
    })
  }
  return input
}

/**
 * Removes browser-shell-injected volatile substrings: cwd, run-ids,
 * timestamps, and other things that change on every run but don't
 * change the LLM's behavior. Each pattern is conservative — they only
 * match obvious volatile shapes so legitimate prompt content survives.
 */
const VOLATILE_PATTERNS: Array<[RegExp, string]> = [
  [/run-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'run-XXXX'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'UUID'],
  [/\/var\/folders\/[^\s"']+/g, '/var/folders/X'],
  [/\/private\/tmp\/[^\s"']+/g, '/tmp/X'],
  [/\/Users\/[^/\s"']+/g, '/Users/X'],
  [/\/home\/[^/\s"']+/g, '/home/X'],
  [/\b\d{13}\b/g, 'TIMESTAMP'],
  [/\b\d{10}\b(?=[^\d])/g, 'EPOCH'],
]

function scrubText(input: unknown): unknown {
  if (typeof input !== 'string') return input
  let out = input
  for (const [pattern, replacement] of VOLATILE_PATTERNS) {
    out = out.replace(pattern, replacement)
  }
  return out
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (val === undefined) return null
    if (val === null) return null
    if (typeof val !== 'object' || Array.isArray(val)) return val
    const sorted: Record<string, unknown> = {}
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[k] = (val as Record<string, unknown>)[k]
    }
    return sorted
  })
}
