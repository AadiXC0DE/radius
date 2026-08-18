// Google Docs fetcher — tries the lightweight `/mobilebasic` HTML
// view first (faster, no permissions issues if the user can view the
// doc). Falls back to the markdown export endpoint when mobilebasic
// is disabled or fails.

import type { ContentFetchContext, ContentFetcher, ContentFetchResult } from './types.ts'
import { networkError, validationError, type ContentFetchError } from './errors.ts'
import { CONTENT_FETCH_FLAGS } from './feature-flags.ts'
import { htmlToMarkdown } from './html-to-markdown.ts'
import { sessionFetch } from './session-fetch.ts'

const GOOGLE_DOCS_HOST = 'docs.google.com'
const GOOGLE_DOCS_PATH_PREFIX = '/document/'

function extractDocId(url: URL): string | null {
  const match = /^\/document\/d\/([^/]+)/.exec(url.pathname)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

function isOkStatus(status: number): boolean {
  return status >= 200 && status < 300
}

function isTruncated(ctx: ContentFetchContext, byteLength: number): boolean {
  return ctx.options.maxBytes !== undefined && byteLength >= ctx.options.maxBytes
}

function googleDocsNetworkError(
  method: 'mobilebasic' | 'export',
  message: string,
  cause?: unknown,
): ContentFetchError {
  return networkError(message, {
    cause,
    integrationName: googleDocsFetcher.name,
    method,
  })
}

async function fetchMobileBasic(
  ctx: ContentFetchContext,
  docId: string,
): Promise<Extract<ContentFetchResult, { ok: true }>> {
  const url = `https://docs.google.com/document/d/${encodeURIComponent(docId)}/mobilebasic`
  const response = await sessionFetch(ctx.session, url, { signal: ctx.signal }, ctx.options)

  if (!isOkStatus(response.status)) {
    throw googleDocsNetworkError('mobilebasic', `mobilebasic returned HTTP ${response.status}`)
  }

  const raw = response.body.toString('utf8')
  if (!raw.trim()) {
    throw googleDocsNetworkError('mobilebasic', 'mobilebasic returned an empty body')
  }

  return {
    ok: true,
    content: {
      markdown: htmlToMarkdown(raw, { stripScripts: true }),
      raw,
      mediaType: 'text/html',
    },
    method: 'mobilebasic',
    truncated: isTruncated(ctx, response.body.byteLength),
  }
}

async function fetchExport(
  ctx: ContentFetchContext,
  docId: string,
): Promise<Extract<ContentFetchResult, { ok: true }>> {
  const url = `https://docs.google.com/feeds/download/documents/export/Export?format=md&id=${encodeURIComponent(docId)}`
  const response = await sessionFetch(ctx.session, url, { signal: ctx.signal }, ctx.options)

  if (!isOkStatus(response.status)) {
    throw googleDocsNetworkError('export', `export returned HTTP ${response.status}`)
  }

  const markdown = response.body.toString('utf8')
  if (!markdown.trim()) {
    throw googleDocsNetworkError('export', 'export returned an empty body')
  }

  return {
    ok: true,
    content: {
      markdown,
      raw: markdown,
      mediaType: 'text/markdown',
    },
    method: 'export',
    truncated: isTruncated(ctx, response.body.byteLength),
  }
}

export const googleDocsFetcher: ContentFetcher = {
  name: 'google-docs',
  version: '1',
  match(url) {
    return url.host === GOOGLE_DOCS_HOST && url.pathname.startsWith(GOOGLE_DOCS_PATH_PREFIX)
  },
  async fetch(ctx) {
    const docId = extractDocId(ctx.url)
    if (!docId) {
      return {
        ok: false,
        error: validationError('notAGoogleDoc', {
          integrationName: googleDocsFetcher.name,
          method: 'match',
          isBenign: true,
        }),
      }
    }

    if (CONTENT_FETCH_FLAGS.USE_GOOGLE_DOCS_MOBILEBASIC) {
      try {
        ctx.log.debug?.(`[content-fetch] Fetching Google Doc via mobilebasic for '${ctx.url.toString()}'`)
        return await fetchMobileBasic(ctx, docId)
      } catch (error) {
        ctx.log.warn?.('[content-fetch] Google Doc mobilebasic fetch failed, falling back to export:', error)
      }
    }

    try {
      return await fetchExport(ctx, docId)
    } catch (exportError) {
      return {
        ok: false,
        error: googleDocsNetworkError(
          'export',
          'Google Docs content fetch failed',
          exportError,
        ),
      }
    }
  },
}
