import type { BrowserTabContext } from '@inspector/contracts'

import { isChatPageUrl } from '../../../../shared/chat/chat-url.ts'

export interface PiBrowserHarnessSurfaceInput {
  provider?: string | null
  currentBrowserTab?: Pick<BrowserTabContext, 'tabId' | 'title' | 'url'> | null
  browserUrl?: string | null
  messageText?: string | null
}

const EXPLICIT_BROWSER_HARNESS_TASK_PATTERNS: ReadonlyArray<RegExp> = [
  /\bbrowser[_ -]?run\b/i,
  /\bbrowser[_ -]?state\b/i,
  /\bbrowser[_ -]?navigate\b/i,
  /\bbrowser[_ -]?use\b/i,
  /\bbrowser harness\b/i,
  /\bpage\.evaluate\b/i,
  /\bcdp\b/i,
  /\bactive tab\b/i,
  /\bnavigate\b/i,
  /\bdegree works\b/i,
  /\bcourse critique\b/i,
]

export function isExplicitPiBrowserHarnessTask(messageText?: string | null): boolean {
  const text = messageText?.trim()
  if (!text) return false
  return EXPLICIT_BROWSER_HARNESS_TASK_PATTERNS.some((pattern) => pattern.test(text))
}

export function isPiBrowserHarnessChatTarget(input: PiBrowserHarnessSurfaceInput): boolean {
  if (input.provider !== 'pi') return false
  const targetUrl = input.currentBrowserTab?.url ?? input.browserUrl ?? ''
  return isChatPageUrl(targetUrl)
}
