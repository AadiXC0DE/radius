// Google Slides fetcher — uses the `/htmlpresent` view (single HTML
// page with all slides flattened), then runs html-to-markdown over it.

import type { ContentFetchContext, ContentFetcher } from './types.ts'
import { networkError, validationError } from './errors.ts'
import { CONTENT_FETCH_FLAGS } from './feature-flags.ts'
import { htmlToMarkdown } from './html-to-markdown.ts'
import { sessionFetch } from './session-fetch.ts'

const GOOGLE_DOCS_HOST = 'docs.google.com'
const GOOGLE_SLIDES_PATH_PREFIX = '/presentation/'
const METHOD = 'htmlpresent'

function extractPresentationId(url: URL): string | null {
  const match = /^\/presentation\/d\/([^/]+)/.exec(url.pathname)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

function isOkStatus(status: number): boolean {
  return status >= 200 && status < 300
}

function isTruncated(ctx: ContentFetchContext, byteLength: number): boolean {
  return ctx.options.maxBytes !== undefined && byteLength >= ctx.options.maxBytes
}

export const googleSlidesFetcher: ContentFetcher = {
  name: 'google-slides',
  version: '1',
  match(url) {
    return url.host === GOOGLE_DOCS_HOST && url.pathname.startsWith(GOOGLE_SLIDES_PATH_PREFIX)
  },
  async fetch(ctx) {
    if (!CONTENT_FETCH_FLAGS.USE_GOOGLE_SLIDES_HTMLPRESENT) {
      return {
        ok: false,
        error: validationError('Google Slides integration disabled', {
          integrationName: googleSlidesFetcher.name,
          method: METHOD,
          isBenign: true,
        }),
      }
    }

    const presentationId = extractPresentationId(ctx.url)
    if (!presentationId) {
      return {
        ok: false,
        error: validationError('notAGoogleSlidesPresentation', {
          integrationName: googleSlidesFetcher.name,
          method: 'match',
          isBenign: true,
        }),
      }
    }

    const url = `https://docs.google.com/presentation/d/${encodeURIComponent(presentationId)}/htmlpresent`
    const response = await sessionFetch(ctx.session, url, { signal: ctx.signal }, ctx.options)

    if (!isOkStatus(response.status)) {
      return {
        ok: false,
        error: networkError('HTMLPresent request failed', {
          integrationName: googleSlidesFetcher.name,
          method: METHOD,
        }),
      }
    }

    const raw = response.body.toString('utf8')
    if (!raw.trim()) {
      return {
        ok: false,
        error: networkError('HTMLPresent response empty', {
          integrationName: googleSlidesFetcher.name,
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
