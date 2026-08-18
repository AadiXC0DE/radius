/**
 * Importing this module registers every JS integration with the
 * `IntegrationController`. Order matters only for tie-breaking when
 * multiple integrations return the same priority for a URL.
 */

import './youtube-transcript-extractor.ts'
import './youtube-video-details-extractor.ts'
import './canvas-file-url-extractor.ts'
import './google-docs-extractor.ts'
import './google-sheets-extractor.ts'
import './google-slides-extractor.ts'
import './google-account-list-extractor.ts'
import './google-docs-list-extractor.ts'
