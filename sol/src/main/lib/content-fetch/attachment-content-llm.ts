/**
 * Final LLM payload formatter — port of Dia's `AttachmentContentLLM`.
 *
 * Takes the resolved attachments (per-bucket) and produces the JSON
 * shape the model sees, with the verbatim Dia bucket naming so prompt
 * snapshots carry over (`queryTabAttachments` / `allTabAttachments` /
 * `skillTabAttachments` / `queryFileAttachments` / etc.).
 *
 * The token-budget pass ranks attachments by intent before truncation,
 * mirroring section 12 of the reference doc:
 *   query* → skill* → all* → suggested* / auto*
 */

import {
  bucketKey,
  bucketCountKey,
  type AttachmentBucket,
} from '../../../shared/content-fetch/attachment-bucket.ts'
import type { ResolvedAttachmentContent } from '@inspector/contracts'
import { getTokenizerRegistry } from './tokenizer.ts'

const BUCKET_RANK_ORDER: AttachmentBucket['kind'][] = [
  'query',
  'skill',
  'all',
  'suggested',
  'auto',
]

export interface BucketedAttachments {
  bucket: AttachmentBucket
  items: ResolvedAttachmentContent[]
}

export interface BuildLLMPayloadOptions {
  buckets: BucketedAttachments[]
  /** Total token budget the prompt builder is willing to spend on attachments. */
  maxTokens: number
  /** Model id used to resolve the right tokenizer. */
  modelId?: string
  /** Optional per-attachment minimum token reserve (e.g. always include the title). */
  minTokensPerAttachment?: number
}

interface AttachmentPayload {
  title: string
  url: string
  body: string
  tokenCount: number
  truncated: boolean
  error?: { code: string; message: string }
}

export interface AttachmentLLMPayload {
  /** Per-bucket payload + count under verbatim-Dia keys. */
  payload: Record<string, unknown>
  /** Total tokens consumed across all attachments. */
  tokensUsed: number
  /** Per-bucket truncation summary, used by telemetry. */
  perBucket: Array<{ bucket: AttachmentBucket; tokens: number; truncated: number }>
}

function rankBuckets(buckets: BucketedAttachments[]): BucketedAttachments[] {
  return [...buckets].sort((a, b) => {
    const ai = BUCKET_RANK_ORDER.indexOf(a.bucket.kind)
    const bi = BUCKET_RANK_ORDER.indexOf(b.bucket.kind)
    if (ai !== bi) return ai - bi
    return a.bucket.resource.localeCompare(b.bucket.resource)
  })
}

function attachmentToPayload(
  att: ResolvedAttachmentContent,
  budget: number,
  modelId?: string,
): AttachmentPayload {
  if (att.error) {
    return {
      title: att.title,
      url: att.canonicalUrl,
      body: '',
      tokenCount: 0,
      truncated: false,
      error: att.error,
    }
  }
  const tokenizer = getTokenizerRegistry().resolve(modelId)
  const truncated = tokenizer.truncate(att.contentMarkdown, budget)
  return {
    title: att.title,
    url: att.canonicalUrl,
    body: truncated.text,
    tokenCount: truncated.tokenCount,
    truncated: truncated.truncated,
  }
}

/**
 * Format the bucket structure into the verbatim Dia payload shape. The
 * model sees per-bucket counts AND per-bucket lists; the split lets it
 * short-circuit on count alone (e.g. "no files attached" → don't emit
 * file-relative tool calls).
 */
export function buildLLMAttachmentPayload(opts: BuildLLMPayloadOptions): AttachmentLLMPayload {
  const ranked = rankBuckets(opts.buckets)
  const minPerAtt = opts.minTokensPerAttachment ?? 64

  // First pass: assign each bucket an even share of the remaining budget,
  // weighted by rank. Higher rank (query) gets 2× weight vs (skill) 1.5× vs
  // (all) 1× vs (suggested/auto) 0.5×.
  const weights: Record<AttachmentBucket['kind'], number> = {
    query: 2,
    skill: 1.5,
    all: 1,
    suggested: 0.5,
    auto: 0.5,
  }
  const totalWeight = ranked.reduce((sum, b) => sum + weights[b.bucket.kind] * Math.max(1, b.items.length), 0)
  const totalBudget = opts.maxTokens

  const payload: Record<string, unknown> = {}
  const perBucket: AttachmentLLMPayload['perBucket'] = []
  let tokensUsed = 0

  for (const bucket of ranked) {
    const items = bucket.items
    const bucketWeight = weights[bucket.bucket.kind] * Math.max(1, items.length)
    const bucketBudget = Math.max(
      items.length * minPerAtt,
      totalWeight === 0 ? 0 : Math.floor(totalBudget * (bucketWeight / totalWeight)),
    )
    const perItemBudget = items.length === 0 ? 0 : Math.max(minPerAtt, Math.floor(bucketBudget / items.length))

    const formatted: AttachmentPayload[] = []
    let bucketTokens = 0
    let truncatedCount = 0
    for (const item of items) {
      const fp = attachmentToPayload(item, perItemBudget, opts.modelId)
      bucketTokens += fp.tokenCount
      if (fp.truncated) truncatedCount += 1
      formatted.push(fp)
    }
    payload[bucketKey(bucket.bucket)] = formatted
    payload[bucketCountKey(bucket.bucket)] = items.length
    perBucket.push({ bucket: bucket.bucket, tokens: bucketTokens, truncated: truncatedCount })
    tokensUsed += bucketTokens
  }

  return { payload, tokensUsed, perBucket }
}
