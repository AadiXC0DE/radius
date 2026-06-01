/**
 * Feature flag surface for the tab-context pipeline. Mirrors Dia's flag
 * naming so the failure-signature table in the iteration skill stays
 * portable across forks.
 *
 * Defaults are conservative: generic extraction + cache + budgeting are
 * on by default; site integrations and the agent tool stay opt-in until
 * we've battle-tested per provider.
 */

export interface TabContextFeatureFlags {
  'tab-context-generic': boolean
  'tab-context-notion': boolean
  'tab-context-github': boolean
  'tab-context-reddit': boolean
  'tab-context-linkedin': boolean
  'tab-context-google-serp': boolean
  'tab-context-youtube-transcript': boolean
  'tab-context-google-docs': boolean
  'tab-context-use-google-docs-mobilebasic': boolean
  'tab-context-google-sheets': boolean
  'tab-context-google-slides': boolean
  'tab-context-canvas': boolean
  'tab-context-pdf': boolean
  'tab-context-parse-pdf-with-ocr': boolean
  'tab-context-pdf-ocr-max-concurrent': number
  'tab-context-timeout-seconds-for-pdf-with-ocr': number
  'tab-context-cache': boolean
  'tab-context-prefetch': boolean
  'tab-context-tokenizer-budget': boolean
  'tab-context-fetch-web-content-tool': boolean
  /** Glob patterns the fetch_web_content tool will accept. */
  'allowed_fetch_web_content_url_patterns': readonly string[]
}

const DEFAULTS: TabContextFeatureFlags = {
  'tab-context-generic': true,
  // Phase 2 site extractors — battle-tested, default on.
  'tab-context-notion': true,
  'tab-context-github': true,
  'tab-context-reddit': true,
  'tab-context-linkedin': true,
  'tab-context-google-serp': true,
  // Phase 3+ integrations stay off by default until battle-tested.
  'tab-context-youtube-transcript': false,
  'tab-context-google-docs': false,
  'tab-context-use-google-docs-mobilebasic': true,
  'tab-context-google-sheets': false,
  'tab-context-google-slides': false,
  'tab-context-canvas': false,
  'tab-context-pdf': true,
  'tab-context-parse-pdf-with-ocr': false,
  'tab-context-pdf-ocr-max-concurrent': 2,
  'tab-context-timeout-seconds-for-pdf-with-ocr': 30,
  'tab-context-cache': true,
  'tab-context-prefetch': false,
  'tab-context-tokenizer-budget': true,
  'tab-context-fetch-web-content-tool': false,
  'allowed_fetch_web_content_url_patterns': [
    'https://*.wikipedia.org/*',
    'https://github.com/*',
    'https://stackoverflow.com/*',
    'https://docs.python.org/*',
    'https://developer.mozilla.org/*',
  ],
}

let current: TabContextFeatureFlags = { ...DEFAULTS }

export function getTabContextFlags(): TabContextFeatureFlags {
  return current
}

export function getTabContextFlag<K extends keyof TabContextFeatureFlags>(
  key: K,
): TabContextFeatureFlags[K] {
  return current[key]
}

export function setTabContextFlag<K extends keyof TabContextFeatureFlags>(
  key: K,
  value: TabContextFeatureFlags[K],
): void {
  current = { ...current, [key]: value }
}

export function resetTabContextFlags(): void {
  current = { ...DEFAULTS }
}

export const TAB_CONTEXT_FLAG_DEFAULTS = DEFAULTS
