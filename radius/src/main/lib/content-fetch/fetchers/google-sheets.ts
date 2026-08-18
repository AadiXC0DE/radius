// Google Sheets fetcher — uses the public HTML export endpoint
// (cheaper than xlsx because it dodges zip parsing in this lightweight
// fetcher). Returns the html-to-markdown rendering of the spreadsheet.

import type { ContentFetchContext, ContentFetcher } from './types.ts'
import { networkError, validationError } from './errors.ts'
import { CONTENT_FETCH_FLAGS } from './feature-flags.ts'
import { htmlToMarkdown } from './html-to-markdown.ts'
import { sessionFetch } from './session-fetch.ts'

const GOOGLE_DOCS_HOST = 'docs.google.com'
const GOOGLE_SHEETS_PATH_PREFIX = '/spreadsheets/'
const DEFAULT_GOOGLE_SHEETS_MAX_BYTES = 2_000_000
const METHOD = 'html-export'

function extractSheetId(url: URL): string | null {
  const match = /^\/spreadsheets\/d\/([^/]+)/.exec(url.pathname)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

function isOkStatus(status: number): boolean {
  return status >= 200 && status < 300
}

function isTruncated(ctx: ContentFetchContext, byteLength: number): boolean {
  const maxBytes = ctx.options.maxBytes ?? DEFAULT_GOOGLE_SHEETS_MAX_BYTES
  return byteLength >= maxBytes
}

export const googleSheetsFetcher: ContentFetcher = {
  name: 'google-sheets',
  version: '1',
  match(url) {
    return url.host === GOOGLE_DOCS_HOST && url.pathname.startsWith(GOOGLE_SHEETS_PATH_PREFIX)
  },
  async fetch(ctx) {
    if (!CONTENT_FETCH_FLAGS.USE_GOOGLE_SHEETS_INTEGRATION) {
      return {
        ok: false,
        error: validationError('Google Sheets integration disabled', {
          integrationName: googleSheetsFetcher.name,
          method: METHOD,
          isBenign: true,
        }),
      }
    }

    const sheetId = extractSheetId(ctx.url)
    if (!sheetId) {
      return {
        ok: false,
        error: validationError('notAGoogleSheet', {
          integrationName: googleSheetsFetcher.name,
          method: 'match',
          isBenign: true,
        }),
      }
    }

    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=html`
    const fetchOptions = {
      ...ctx.options,
      maxBytes: ctx.options.maxBytes ?? DEFAULT_GOOGLE_SHEETS_MAX_BYTES,
    }
    const response = await sessionFetch(ctx.session, url, { signal: ctx.signal }, fetchOptions)

    if (!isOkStatus(response.status)) {
      return {
        ok: false,
        error: networkError('Sheets export request failed', {
          integrationName: googleSheetsFetcher.name,
          method: METHOD,
        }),
      }
    }

    const raw = response.body.toString('utf8')
    if (!raw.trim()) {
      return {
        ok: false,
        error: networkError('Sheets export response empty', {
          integrationName: googleSheetsFetcher.name,
          method: METHOD,
        }),
      }
    }

    return {
      ok: true,
      content: {
        markdown: htmlToMarkdown(raw, { stripScripts: true }),
        raw,
        mediaType: 'text/html',
      },
      method: METHOD,
      truncated: isTruncated(ctx, response.body.byteLength),
    }
  },
}
