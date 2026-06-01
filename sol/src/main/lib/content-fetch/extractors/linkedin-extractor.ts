/**
 * LinkedIn extractor — `#experience` plus role-aware h3 anchors. Falls
 * back to `main` for company pages / posts.
 */

import { registerExtractor } from '../content-fetch-controller.ts'
import { buildSiteExtractor } from './site-extractor-factory.ts'

const LINKEDIN_EXTRACTOR = buildSiteExtractor({
  name: 'linkedin',
  ruleName: 'linkedin',
  priority: 100,
  featureFlag: 'tab-context-linkedin',
})

registerExtractor(LINKEDIN_EXTRACTOR)
