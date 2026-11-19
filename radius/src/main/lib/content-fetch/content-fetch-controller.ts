/**
 * Main-process orchestration for tab attachments. Mirrors Dia's
 * `ContentFetchController._fetchContent`: takes a descriptor, routes
 * by URL pattern, dispatches the renderer extraction, runs html2markdown,
 * returns a `FetchedContent` (and a wrapped `ResolvedAttachmentContent`
 * for the prompt-builder).
 *
 * Phase 1 ships the generic path only. Phases 2/3/4 register their
 * extractors via `registerExtractor` so the routing layer stays in one
 * file.
 */

import type {
  BrowserTabAttachmentDescriptor,
  ResolvedAttachmentContent,
} from '@inspector/contracts'
import {
  ContentFetchError,
  type ContentFetchOptions,
  type FetchedContent,
} from '../../../shared/content-fetch/content-fetch-models.ts'
import {
  CONTENT_FETCH_EXTRACT_CHANNEL,
  type ExtractRequest,
  type ExtractResponse,
} from '../../../shared/content-fetch/tab-attachment-contracts.ts'
import { tabContextDebugLog } from './debug-log.ts'
import { genericExtract } from './extractors/generic-extractor.ts'
import { getURLRateLimiters } from './url-rate-limiters.ts'
import { emitFetch, emitTelemetry } from './telemetry.ts'

export type ExtractorName =
  | 'generic'
  | 'notion'
  | 'github'
  | 'reddit'
  | 'linkedin'
  | 'google-serp'
  | 'youtube-transcript'
  | 'youtube-video-details'
  | 'canvas-file-url'
  | 'canvas-lms'
  | 'google-docs'
  | 'google-sheets'
  | 'google-slides'
  | 'pdf'

export interface ExtractorContext {
  descriptor: BrowserTabAttachmentDescriptor
  options: ContentFetchOptions
  /**
   * Acquire raw page content from the renderer. Throws `ContentFetchError`
   * on transport failures or payload-cap violations.
   */
  acquire: (req: Omit<ExtractRequest, 'requestId'>) => Promise<ExtractResponse & { ok: true }>
}

export interface Extractor {
  name: ExtractorName
  /** Returns a numeric priority when this extractor handles `url`; undefined otherwise. */
  match(url: string): number | undefined
  run(context: ExtractorContext): Promise<{
    markdown: string
    methods: string[]
    title?: string
    references?: { index: number; url: string; title?: string }[]
  }>
}

const extractors: Map<ExtractorName, Extractor> = new Map()

export function registerExtractor(extractor: Extractor): void {
  extractors.set(extractor.name, extractor)
  tabContextDebugLog('[CF] registered extractor', extractor.name)
}

export function listExtractors(): ExtractorName[] {
  return Array.from(extractors.keys())
}

export function clearExtractors(): void {
  extractors.clear()
}

/**
 * Resolve the matching extractor for `url`. The generic extractor
 * always wins ties as the lowest-priority fallback.
 */
export function pickExtractor(url: string): Extractor | undefined {
  let best: { extractor: Extractor; priority: number } | null = null
  for (const extractor of extractors.values()) {
    const p = extractor.match(url)
    if (p === undefined) continue
    if (!best || p > best.priority) best = { extractor, priority: p }
  }
  return best?.extractor
}

const DEFAULT_TIMEOUT_MS = 15_000

/**
 * Renderer transport. The Electron main process sets this at startup
 * via `setRendererTransport`. Tests inject a mock.
 */
export type RendererTransport = (request: ExtractRequest) => Promise<ExtractResponse>
let rendererTransport: RendererTransport | null = null

export function setRendererTransport(transport: RendererTransport | null): void {
  rendererTransport = transport
}

export function getRendererTransport(): RendererTransport | null {
  return rendererTransport
}

let nextRequestId = 0

function makeRequestId(): string {
  nextRequestId += 1
  return `cf-${Date.now()}-${nextRequestId}`
}

async function transportAcquire(
  base: Omit<ExtractRequest, 'requestId'>,
): Promise<ExtractResponse & { ok: true }> {
  if (!rendererTransport) {
    throw new ContentFetchError('invalidState', 'Renderer transport not initialised; call setRendererTransport()')
  }
  const requestId = makeRequestId()
  tabContextDebugLog(
    '[CF] dispatch tabId=', base.tabId,
    'channel=', CONTENT_FETCH_EXTRACT_CHANNEL,
    'reqId=', requestId,
    'timeoutMs=', base.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  )
  const response = await rendererTransport({ ...base, requestId })
  if (!response.ok) {
    tabContextDebugLog('[CF] extract failed code=', response.code, 'tabId=', base.tabId)
    throw new ContentFetchError(
      (response.code as ContentFetchError['code']) ?? 'extractorThrew',
      response.message,
      response.context,
    )
  }
  return response
}

export interface FetchTabAttachmentResult {
  fetched: FetchedContent
  resolved: ResolvedAttachmentContent
}

/** v1 url-transform: identity. Phase 5 swaps in URLRewritingUtilities. */
export function defaultUrlTransform(url: string): string {
  return url
}

/** v1 url-hash: stable djb2 of the URL; Phase 5 mixes in rule version. */
export function defaultUrlHash(url: string): string {
  let h = 5381
  for (let i = 0; i < url.length; i += 1) {
    h = ((h << 5) + h + url.charCodeAt(i)) | 0
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/**
 * Resolve a single tab attachment to its rendered markdown content.
 * Phase 1 is the v1 happy path: rate-limit → generic extract → wrap.
 */
export async function fetchTabAttachment(
  descriptor: BrowserTabAttachmentDescriptor,
  options: ContentFetchOptions,
): Promise<FetchTabAttachmentResult> {
  const url = descriptor.url ?? ''
  if (!url) {
    throw new ContentFetchError('invalidState', 'descriptor.url is required for fetchTabAttachment')
  }

  const limiter = getURLRateLimiters().tryAcquire(url)
  if (!limiter.ok) {
    throw new ContentFetchError('domainBlockedForScrapes', limiter.reason, { url })
  }

  const extractor = options.forceExtractor
    ? extractors.get(options.forceExtractor as ExtractorName)
    : pickExtractor(url) ?? extractors.get('generic')
  if (!extractor) {
    throw new ContentFetchError('NoPDFExtractionMethodsError', 'No extractor registered for ' + url)
  }

  tabContextDebugLog('[CF] route', url, '→', extractor.name)

  const ctx: ExtractorContext = {
    descriptor,
    options,
    acquire: transportAcquire,
  }

  const startedAt = Date.now()
  let out: Awaited<ReturnType<Extractor['run']>>
  try {
    out = await extractor.run(ctx)
  } catch (err) {
    if (err instanceof ContentFetchError) {
      // The code is in the event name. Fetcher messages can quote the page URL.
      emitTelemetry({
        name: `inspector.tab-context.error.${err.code}` as Parameters<typeof emitTelemetry>[0]['name'],
        attributes: { extractor: extractor.name },
      })
    }
    throw err
  }
  const elapsed = Date.now() - startedAt
  emitFetch({
    extractor: extractor.name,
    elapsedMs: elapsed,
    bytes: out.markdown.length,
    methods: out.methods.join(','),
  })

  const canonicalUrl = defaultUrlTransform(url)
  const urlTransformHash = defaultUrlHash(canonicalUrl)
  const fetched: FetchedContent = {
    methods: out.methods,
    conversionStrategy: options.conversionStrategy ?? 'convertHTMLToMarkdown',
    urlTransformHash,
    linkStyle: options.linkStyle ?? 'inline',
    webContent: out.markdown,
    prefetchExpiry: Date.now() + 5 * 60 * 1000,
    maxRefreshPeriod: 60 * 60 * 1000,
    maxAliveRefreshPeriod: 24 * 60 * 60 * 1000,
    debug: { elapsedMs: elapsed, extractor: extractor.name },
  }
  const resolved: ResolvedAttachmentContent = {
    descriptor,
    canonicalUrl,
    urlTransformHash,
    title: out.title ?? descriptor.title ?? descriptor.label ?? canonicalUrl,
    contentMarkdown: out.markdown,
    methods: out.methods,
    conversionStrategy: fetched.conversionStrategy,
    linkStyle: fetched.linkStyle,
    fetchedAt: Date.now(),
    truncated: false,
  }
  return { fetched, resolved }
}

/* -------------------------------------------------------------------------- */
/* Built-in generic extractor (always available).                             */
/* -------------------------------------------------------------------------- */

const GENERIC_EXTRACTOR: Extractor = {
  name: 'generic',
  match: () => 0,
  async run(ctx): Promise<{
    markdown: string
    methods: string[]
    title?: string
  }> {
    const url = ctx.descriptor.url ?? ''
    const response = await ctx.acquire({
      tabId: ctx.descriptor.tabId ?? ctx.descriptor.tabIds[0],
      timeoutMs: ctx.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      conversionStrategy: ctx.options.conversionStrategy ?? 'convertHTMLToMarkdown',
      linkStyle: ctx.options.linkStyle ?? 'inline',
      partition: ctx.options.partition,
    })
    const result = genericExtract({
      html: response.payload,
      url,
      title: response.title,
      linkStyle: ctx.options.linkStyle ?? 'inline',
      includeTitle: false,
    })
    return {
      markdown: result.markdown,
      methods: ['generic'],
      title: response.title,
    }
  },
}

registerExtractor(GENERIC_EXTRACTOR)

/**
 * Run the built-in generic extractor against the same `ExtractorContext`
 * a site-specific extractor received. Used by the fetcher adapter to
 * fall back to html2markdown of the page body when a site fetcher
 * returns `ok:false` benign — so users always get some page context
 * for an @-mentioned tab even when the specialized extractor decides
 * the page shape isn't its flavor (e.g., reddit homepage feed vs.
 * thread page).
 */
export function runGenericExtractor(ctx: ExtractorContext): ReturnType<Extractor['run']> {
  return GENERIC_EXTRACTOR.run(ctx)
}

/**
 * Convenience for tests: run the generic extractor against a raw HTML
 * blob without going through the renderer transport.
 */
export function fetchTabAttachmentFromHTML(
  descriptor: BrowserTabAttachmentDescriptor,
  html: string,
  options: ContentFetchOptions = { source: 'user-attached-tab', callSource: 'chat' },
): FetchTabAttachmentResult {
  const url = descriptor.url ?? 'about:blank'
  const result = genericExtract({
    html,
    url,
    title: descriptor.title,
    linkStyle: options.linkStyle ?? 'inline',
  })
  const canonicalUrl = defaultUrlTransform(url)
  const urlTransformHash = defaultUrlHash(canonicalUrl)
  const fetched: FetchedContent = {
    methods: ['generic-from-html'],
    conversionStrategy: options.conversionStrategy ?? 'convertHTMLToMarkdown',
    urlTransformHash,
    linkStyle: options.linkStyle ?? 'inline',
    webContent: result.markdown,
    prefetchExpiry: Date.now() + 5 * 60 * 1000,
    maxRefreshPeriod: 60 * 60 * 1000,
    maxAliveRefreshPeriod: 24 * 60 * 60 * 1000,
    debug: result.debug,
  }
  const resolved: ResolvedAttachmentContent = {
    descriptor,
    canonicalUrl,
    urlTransformHash,
    title: descriptor.title ?? descriptor.label ?? canonicalUrl,
    contentMarkdown: result.markdown,
    methods: fetched.methods,
    conversionStrategy: fetched.conversionStrategy,
    linkStyle: fetched.linkStyle,
    fetchedAt: Date.now(),
    truncated: false,
  }
  return { fetched, resolved }
}
