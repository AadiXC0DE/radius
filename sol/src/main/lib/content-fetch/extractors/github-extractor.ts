/**
 * GitHub extractor — issue / PR / discussion content.
 *
 * Selectors target the modern GitHub UI: `issue-viewer-container`
 * for issues, `[data-testid='comment-viewer']` for threaded comments.
 * Falls back to `[role='main']` when the page is a non-standard view.
 */

import { registerExtractor } from '../content-fetch-controller.ts'
import { buildSiteExtractor } from './site-extractor-factory.ts'

const GITHUB_EXTRACTOR = buildSiteExtractor({
  name: 'github',
  ruleName: 'github',
  priority: 100,
  featureFlag: 'tab-context-github',
})

registerExtractor(GITHUB_EXTRACTOR)
