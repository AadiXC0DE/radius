// Telemetry shape for the ported electron-dev fetchers.
//
// Radius has its own broader telemetry pipeline in `../telemetry.ts`; this
// is the narrower per-fetch event shape that electron-dev's tests
// import. They're disjoint surfaces — kept separate so the port is
// traceable.

import type { ContentFetchErrorCategory } from './errors.ts'

export type ContentFetchEvent = {
  integrationName: string
  method: string
  urlHost: string
  durationMs: number
  success: boolean
  errorCategory?: ContentFetchErrorCategory
  byteCount?: number
  truncated?: boolean
  fallbackUsed?: boolean
  version: string
}

export function recordContentFetch(event: ContentFetchEvent): void {
  console.debug('[content-fetch]', event)
}
