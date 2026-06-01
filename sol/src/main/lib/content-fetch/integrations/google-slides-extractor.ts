/**
 * Google Slides integration — pulls the `htmlpresent` endpoint, which
 * returns a single HTML document with all slides inline. Cheap to extract.
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface GoogleSlidesResponse {
  presentationId: string
  html: string
}

const PRES_ID_RE = /\/presentation\/d\/([a-zA-Z0-9_-]+)/

function parsePresentationId(url: string): string | null {
  const m = PRES_ID_RE.exec(url)
  return m ? m[1] : null
}

const INTEGRATION: Integration<GoogleSlidesResponse> = {
  name: 'google-slides',
  version: 1,
  match(url: string): number | undefined {
    return /^https?:\/\/docs\.google\.com\/presentation\//.test(url) ? 100 : undefined
  },
  async run(ctx: IntegrationContext): Promise<GoogleSlidesResponse> {
    const presentationId = parsePresentationId(ctx.url)
    if (!presentationId) {
      throw new IntegrationError('VALIDATION', 'Failed to construct htmlpresent URL', { url: ctx.url })
    }
    const url = `https://docs.google.com/presentation/d/${presentationId}/htmlpresent`
    const headers: Record<string, string> = {}
    if (ctx.cookieHeader) headers['Cookie'] = ctx.cookieHeader
    let resp: Response
    try {
      resp = await ctx.fetchWithSession(url, { headers })
    } catch (err) {
      throw new IntegrationError('NETWORK', 'HTMLPresent request failed: ' + (err instanceof Error ? err.message : String(err)), { url })
    }
    if (!resp.ok) {
      throw new IntegrationError('NETWORK', `HTMLPresent response error status=${resp.status}`, { url, status: resp.status })
    }
    const html = await resp.text()
    if (!html || html.trim().length === 0) {
      throw new IntegrationError('VALIDATION', 'HTMLPresent response empty', { url })
    }
    return { presentationId, html }
  },
}

registerIntegration(INTEGRATION)

export const __test = { parsePresentationId }
