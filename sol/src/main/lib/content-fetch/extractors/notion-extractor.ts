/**
 * Notion extractor — opens the analytics pane via injected JS, polls for
 * the `arc-notion-analytics-ready` marker, then scrapes the
 * `notion-page-content` / DB selectors.
 *
 * The pre-injection JS lives in the rules provider (so it travels with
 * the rule's version number for cache invalidation).
 */

import { registerExtractor } from '../content-fetch-controller.ts'
import { buildSiteExtractor } from './site-extractor-factory.ts'

const NOTION_EXTRACTOR = buildSiteExtractor({
  name: 'notion',
  ruleName: 'notion',
  priority: 100,
  featureFlag: 'tab-context-notion',
  postProcess: (md) => md.replace(/(?:\n\s*){3,}/g, '\n\n'),
})

registerExtractor(NOTION_EXTRACTOR)
