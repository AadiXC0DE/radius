/**
 * Google account list — port of Dia's `GoogleAccountList/v1.js`.
 *
 * Reads the undocumented `accounts.google.com/ListAccounts` endpoint
 * and parses Google's nested JSON-array protocol:
 *   outerArray[1][i] = [_, _, name, email, ...]
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface GoogleAccountListResponse {
  accounts: { index: number; name: string; email: string }[]
}

const ENDPOINT = 'https://accounts.google.com/ListAccounts'

export function parseListAccountsBody(body: string): GoogleAccountListResponse {
  // Google prefixes JSON with `)]}'` to defeat XSSI.
  const cleaned = body.replace(/^\)]\}'\s*/, '')
  let outer: unknown
  try {
    outer = JSON.parse(cleaned)
  } catch (err) {
    throw new IntegrationError('PARSING', 'ListAccounts response is not JSON: ' + (err instanceof Error ? err.message : String(err)))
  }
  if (!Array.isArray(outer) || !Array.isArray(outer[1])) {
    throw new IntegrationError('VALIDATION', 'ListAccounts: expected outer[1] to be an array')
  }
  const accounts: GoogleAccountListResponse['accounts'] = []
  outer[1].forEach((entry, index) => {
    if (!Array.isArray(entry)) return
    const name = typeof entry[2] === 'string' ? entry[2] : ''
    const email = typeof entry[3] === 'string' ? entry[3] : ''
    if (!email) return
    accounts.push({ index, name, email })
  })
  return { accounts }
}

const INTEGRATION: Integration<GoogleAccountListResponse> = {
  name: 'google-account-list',
  version: 1,
  match(): number | undefined {
    return undefined // never auto-routed; called explicitly
  },
  async run(ctx: IntegrationContext): Promise<GoogleAccountListResponse> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (ctx.cookieHeader) headers['Cookie'] = ctx.cookieHeader
    let resp: Response
    try {
      resp = await ctx.fetchWithSession(ENDPOINT, {
        method: 'POST',
        body: '{}',
        headers,
      })
    } catch (err) {
      throw new IntegrationError('NETWORK', 'ListAccounts fetch failed: ' + (err instanceof Error ? err.message : String(err)))
    }
    if (!resp.ok) {
      throw new IntegrationError('NETWORK', `ListAccounts status=${resp.status}`)
    }
    const body = await resp.text()
    return parseListAccountsBody(body)
  },
}

registerIntegration(INTEGRATION)

export const __test = { parseListAccountsBody, ENDPOINT }
