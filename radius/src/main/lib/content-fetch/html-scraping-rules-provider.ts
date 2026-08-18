/**
 * Site-aware scraping rules registry — port of Dia's
 * `HTMLScrapingRulesProvider`. Each entry pairs a URL matcher with:
 *   - `selectors`  : ordered list of CSS / XPath selectors
 *   - `isReadyXPath` (optional): polled before scraping for SPAs
 *   - `javaScriptCode` (optional): pre-injected before the readiness poll
 *   - `linkStyle` (optional): override the default link rendering
 *   - `version`: bumped when the rules change so the cache invalidates
 */

import type { LinkStyle } from '../../../shared/content-fetch/content-fetch-models.ts'

export interface HTMLScrapingRule {
  /** Stable name used in cache keys + telemetry. */
  name: string
  /** RegExp the URL must match. */
  urlMatcher: RegExp
  /** Ordered selectors; the first one with a hit wins (mirrors Dia). */
  selectors: string[]
  /** Optional readiness XPath; the renderer waits for it before dumping HTML. */
  isReadyXPath?: string
  /** Optional pre-injected JS run before the readiness poll. */
  javaScriptCode?: string
  /** Override link rendering for this site (e.g. `reference` for SERP). */
  linkStyle?: LinkStyle
  /** Bumped on rule changes; mixed into the cache key by Phase 5. */
  version: number
  /**
   * Numeric priority returned by extractor.match(). Higher = preferred.
   * Mirrors Dia's deterministic ordering when two rules overlap.
   */
  priority: number
}

const rules: HTMLScrapingRule[] = []

export function registerScrapingRule(rule: HTMLScrapingRule): void {
  rules.push(rule)
}

export function clearScrapingRules(): void {
  rules.length = 0
}

export function listScrapingRules(): readonly HTMLScrapingRule[] {
  return rules
}

export function findScrapingRule(url: string): HTMLScrapingRule | undefined {
  let best: { rule: HTMLScrapingRule; priority: number } | null = null
  for (const rule of rules) {
    if (!rule.urlMatcher.test(url)) continue
    if (!best || rule.priority > best.priority) best = { rule, priority: rule.priority }
  }
  return best?.rule
}

/* -------------------------------------------------------------------------- */
/* Built-in rules — verbatim port of section 4 of the Dia reference doc.      */
/* -------------------------------------------------------------------------- */

const NOTION_PRE_INJECTION_JS = `
(async () => {
  const openedFlag = '__arc_notion_analytics_opened_via_topbar';
  const clickAnalyticsTab = async () => {
    const analyticsButton = document.querySelector('#UpdateSidebar-tab-1');
    if (!analyticsButton) {
      const topbarButton = document.querySelector(
        '.notion-topbar-action-buttons [role="button"]'
      );
      if (topbarButton) topbarButton.click();
      return true;
    }
    analyticsButton.click();
  };
  await clickAnalyticsTab();
  const markerId = 'arc-notion-analytics-ready';
  if (!document.getElementById(markerId)) {
    const meta = document.createElement('meta');
    meta.id = markerId;
    meta.name = markerId;
    meta.content = 'true';
    document.documentElement.appendChild(meta);
  }
  return 'OK';
})()
`

registerScrapingRule({
  name: 'notion',
  urlMatcher: /^https?:\/\/(www\.)?notion\.so\//,
  isReadyXPath: "//*[@id='arc-notion-analytics-ready']",
  javaScriptCode: NOTION_PRE_INJECTION_JS,
  selectors: [
    "[class*='notion-page-content']",
    "[id='arc-notion-analytics-ready']",
    "[class*='notion-table-view-header-cell']",
    "[class*='notion-table-view-row']",
    "[class*='notion-table-view-cell']",
  ],
  version: 1,
  priority: 100,
})

registerScrapingRule({
  name: 'github',
  urlMatcher: /^https?:\/\/(www\.)?github\.com\//,
  selectors: [
    'issue-viewer-container',
    "[data-testid='issue-body']",
    "[data-testid='comment-viewer']",
    "[role='main']",
  ],
  version: 1,
  priority: 100,
})

registerScrapingRule({
  name: 'reddit',
  urlMatcher: /^https?:\/\/(www\.|old\.)?reddit\.com\//,
  selectors: ['shreddit-comment', "[role='main']"],
  version: 1,
  priority: 100,
})

registerScrapingRule({
  name: 'linkedin',
  urlMatcher: /^https?:\/\/(www\.)?linkedin\.com\//,
  selectors: [
    "main #experience",
    "main",
  ],
  version: 1,
  priority: 100,
})

registerScrapingRule({
  name: 'google-serp',
  urlMatcher: /^https?:\/\/(www\.)?google\.[a-z.]+\/search\?/,
  // Selector ordering matches Dia's `mainContentFirst` strategy: try
  // the substantive results containers FIRST, then drop down to the
  // OneBox / Knowledge-Card widgets if the page has no organic
  // results, then a last-resort `[role='main']`. The previous order
  // listed `[data-attrid]` first, but Google decorates many top-level
  // chrome elements (saved-search "Delete" affordance, settings menu,
  // etc.) with that attribute; first-match-wins on the matcher used
  // to harvest 7 chars from a "Delete" widget for a 900KB SERP page.
  // The bare `[data-attrid]` is also corrected to the actual Knowledge-
  // Card prefix selectors Dia's `GoogleOneBox` extracts (`kc:` etc.).
  selectors: [
    // Real organic-results containers, in narrowing order.
    "[id='rso']",
    "[id='search']",
    "[id='rcnt']",
    "[id='center_col']",
    // Knowledge Card / OneBox widgets — additive context when present.
    // Knowledge cards (general)
    "[data-attrid^='kc:']",
    // Featured answer / definition / unit / currency / weather /
    // translate widgets.
    "[class*='gsrt']",
    "[class*='vk_bk']",
    "[id='wob_dts']",
    "[id='tw-main']",
    "[class*='knowledge-currency__updatable-data-column']",
    "[class*='CR33Se']",
    "[class*='VpH2eb']",
    // Last-resort generic main-region fallback.
    "[role='main']",
  ],
  linkStyle: 'reference',
  version: 2,
  priority: 90,
})
