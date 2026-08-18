// Flat boolean feature-flag table for the ported electron-dev fetchers.
// Mirrors electron-dev's `CONTENT_FETCH_FLAGS`. Lives separately from
// radius's existing `feature-flags.ts` (which has a richer schema with
// number/string flags + a default-getter function) to avoid mixing two
// flag systems with different update mechanisms.
//
// In due course these can be merged into radius's main feature-flags
// surface, but that's a follow-up — keeping them separate now makes the
// port traceable and reversible.

export const CONTENT_FETCH_FLAGS = {
  USE_GOOGLE_DOCS_MOBILEBASIC: true,
  USE_GOOGLE_SLIDES_HTMLPRESENT: true,
  USE_GOOGLE_SHEETS_INTEGRATION: true,
  USE_SLACK_INTEGRATION: true,
  USE_PAGE_CONTENT_EXTRACTION: true,
  YOUTUBE_TRANSCRIPT_HTML_FALLBACK: true,
  GCAL_SCRAPING: true,
  GITHUB_FETCH: true,
  GITHUB_SEARCH: true,
  LINKEDIN_SEARCH: true,
  LINEAR_SEARCH: true,
  ATLASSIAN_SEARCH: true,
  NOTION_AUTO_TOOLS: true,
  CANVAS_PDF: true,
} as const
