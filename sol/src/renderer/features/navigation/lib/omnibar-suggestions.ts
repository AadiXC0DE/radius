import type { OmnibarOverlaySuggestion } from '@shared/omnibar-overlay/contracts'

/**
 * Build the synchronous typed-search fallback suggestion list used while
 * real omnibox suggestions are being computed.
 *
 * Three call sites need this exact shape: the initial overlay open (so the
 * panel has something to render before omnibox/suggest resolves), the
 * debounced input handler (so each keystroke shows an instant search row),
 * and the loadNativeSuggestions tail (when omnibox returns zero matches).
 *
 * The caller supplies the full match `id` (typically
 * `${promptId}:typed-search`) so the same id is reused across the lifetime
 * of one overlay session and recordSelection has a stable identifier.
 *
 * Returns an empty array when `query` is blank so callers can splat the
 * result without an extra null check.
 *
 * Why this exists at all: `cv.omnibox.suggest` only resolves once, with
 * the FINAL batch from chromium's AutocompleteController (~200–300ms).
 * Without this fallback, every keystroke would leave the dropdown empty
 * for that window. See the doc block on `OmniboxCapableWebContents` in
 * `address-bar.tsx` for the full picture, including what platform API
 * surface would let us remove this workaround.
 */
export function buildTypedSearchFallback(params: {
  id: string
  query: string
  searchDescription: string
}): OmnibarOverlaySuggestion[] {
  const trimmed = params.query.trim()
  if (!trimmed) return []
  return [
    {
      id: params.id,
      title: trimmed,
      subtitle: params.searchDescription,
      url: trimmed,
      fillIntoEdit: trimmed,
      inlineAutocompletion: '',
      type: 'search',
      allowedToBeDefaultMatch: true,
    },
  ]
}

/** Index a suggestion list by `url` for O(1) selection lookup. */
export function indexSuggestionsByUrl(
  suggestions: OmnibarOverlaySuggestion[],
): Map<string, OmnibarOverlaySuggestion> {
  return new Map(suggestions.map((suggestion) => [suggestion.url, suggestion]))
}
