/**
 * Importing this module registers every site-specific extractor with the
 * `ContentFetchController`. Order matters only for tie-breaking when
 * multiple extractors return the same priority for a URL.
 */

import './notion-extractor.ts'
import './github-extractor.ts'
import './reddit-extractor.ts'
import './linkedin-extractor.ts'
import './google-serp-extractor.ts'
