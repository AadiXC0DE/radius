/**
 * Reddit extractor — `shreddit-comment` traversal for the new UI;
 * falls back to `[role='main']` for old.reddit.com.
 */

import { registerExtractor } from '../content-fetch-controller.ts'
import { buildSiteExtractor } from './site-extractor-factory.ts'

const REDDIT_EXTRACTOR = buildSiteExtractor({
  name: 'reddit',
  ruleName: 'reddit',
  priority: 100,
  featureFlag: 'tab-context-reddit',
})

registerExtractor(REDDIT_EXTRACTOR)
