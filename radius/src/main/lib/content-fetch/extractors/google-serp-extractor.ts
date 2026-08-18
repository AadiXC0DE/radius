/**
 * Google SERP extractor — knowledge cards, featured answer, weather,
 * translate widget, currency converter, etc. Renders with reference-style
 * links so the result page stays readable.
 */

import { registerExtractor } from '../content-fetch-controller.ts'
import { buildSiteExtractor } from './site-extractor-factory.ts'

const GOOGLE_SERP_EXTRACTOR = buildSiteExtractor({
  name: 'google-serp',
  ruleName: 'google-serp',
  priority: 90,
  featureFlag: 'tab-context-google-serp',
})

registerExtractor(GOOGLE_SERP_EXTRACTOR)
