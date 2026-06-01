/**
 * Google Docs list — port of Dia's `GoogleDocsList/v1.js`.
 *
 * Hits a credentialed Drive feed and parses `jsonData.items` into
 * `[{ itemId, title }]`. Cookies inherited from the WebContents session.
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface GoogleDocsListResponse {
  items: { itemId: string; title: string }[]
}

const DEFAULT_ENDPOINT = 'https://docs.google.com/document/u/0/feeds/default/private/full?alt=json&max-results=50'

export function parseDocsListBody(body: string): GoogleDocsListResponse {
  const cleaned = body.replace(/^\)]\}'\s*/, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch (err) {
    throw new IntegrationError('PARSING', 'docs list response is not JSON: ' + (err instanceof Error ? err.message : String(err)))
  }
  const obj = parsed as { feed?: { entry?: unknown[] }; items?: unknown[] }
  const rawItems = (Array.isArray(obj.items) ? obj.items : obj.feed?.entry) ?? []
  const items: GoogleDocsListResponse['items'] = []
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const itemId = typeof r.id === 'string'
      ? r.id
      : typeof (r.id as { $t?: string } | undefined)?.$t === 'string'
        ? (r.id as { $t: string }).$t
        : ''
    const title = typeof r.title === 'string'
      ? r.title
      : typeof (r.title as { $t?: string } | undefined)?.$t === 'string'
        ? (r.title as { $t: string }).$t
        : ''
    if (itemId && title) items.push({ itemId, title })
  }
  return { items }
}

const INTEGRATION: Integration<GoogleDocsListResponse> = {
  name: 'google-docs-list',
  version: 1,
  match(): number | undefined {
    return undefined // explicit call
  },
  async run(ctx: IntegrationContext): Promise<GoogleDocsListResponse> {
    const headers: Record<string, string> = {}
    if (ctx.cookieHeader) headers['Cookie'] = ctx.cookieHeader
    let resp: Response
    try {
      resp = await ctx.fetchWithSession(DEFAULT_ENDPOINT, { headers })
    } catch (err) {
      throw new IntegrationError('NETWORK', 'docs list fetch failed: ' + (err instanceof Error ? err.message : String(err)))
    }
    if (!resp.ok) {
      throw new IntegrationError('NETWORK', `docs list status=${resp.status}`)
    }
    const body = await resp.text()
    return parseDocsListBody(body)
  },
}

registerIntegration(INTEGRATION)

export const __test = { parseDocsListBody, DEFAULT_ENDPOINT }
