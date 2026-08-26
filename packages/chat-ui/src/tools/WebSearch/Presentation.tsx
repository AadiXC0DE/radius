import * as React from 'react'
import { AlertCircle, ExternalLink, Globe, LoaderCircle } from 'lucide-react'

export interface WebSearchResult {
  title: string
  url: string
  snippet: string
  metadata?: Record<string, unknown>
}

export interface WebSearchToolPresentationProps {
  active: boolean
  query?: string
  results: WebSearchResult[]
  totalResults?: number
  errorMessage?: string
  getDomain: (url: string) => string
  shimmerStyle?: React.CSSProperties
}

export function WebSearchToolPresentation({
  active,
  query = '',
  results,
  totalResults = results.length,
  errorMessage,
  getDomain,
  shimmerStyle,
}: WebSearchToolPresentationProps) {
  if (errorMessage) {
    return (
      <div className="rounded-lg border border-(--chat-browser-status-danger-ring) bg-(--chat-surface-elevated) p-3 text-xs">
        <div className="flex items-center gap-2 text-(--chat-browser-status-danger)">
          <AlertCircle className="size-4" />
          <span className="font-medium">Search failed</span>
          {query ? <span className="opacity-80">"{query}"</span> : null}
        </div>
        <p className="mt-2 text-(--chat-browser-status-danger)">{errorMessage}</p>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-lg border border-(--chat-surface-border) bg-(--chat-surface-elevated) text-xs text-(--chat-message-text)">
      <header className="flex items-center justify-between border-b border-(--chat-surface-border) px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {active ? (
            <LoaderCircle className="size-4 shrink-0 animate-spin text-(--browser-chrome-icon)" />
          ) : (
            <Globe className="size-4 shrink-0 text-violet-500 dark:text-violet-400" />
          )}

          {active ? (
            <span className="font-medium" style={shimmerStyle}>
              <span className="text-(--browser-chrome-icon)">Searching</span>
              {query ? <span className="ml-1 text-(--browser-chrome-icon) opacity-80">"{query}"</span> : null}
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2">
              <span className="font-medium text-(--chat-message-text)">Searched</span>
              {query ? <span className="truncate text-(--browser-chrome-icon)">"{query}"</span> : null}
            </span>
          )}
        </div>

        {!active && totalResults > 0 ? (
          <span className="shrink-0 text-[10px] text-(--browser-chrome-icon)">
            {totalResults} {totalResults === 1 ? 'result' : 'results'}
          </span>
        ) : null}
      </header>

      {!active && results.length > 0 ? (
        <div className="max-h-64 divide-y divide-(--chat-surface-border) overflow-auto">
          {results.slice(0, 5).map((result, idx) => (
            <div key={`${result.url}-${idx}`} className="px-3 py-2 transition-colors hover:bg-(--chat-surface-muted)">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <a
                    href={result.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="line-clamp-1 font-medium text-(--chat-browser-link) hover:underline"
                  >
                    {result.title || 'Untitled'}
                  </a>
                  <div className="mt-0.5 truncate text-[9px] text-emerald-600 dark:text-emerald-400">
                    {getDomain(result.url)}
                  </div>
                  {result.snippet ? (
                    <p className="mt-1 line-clamp-2 leading-relaxed text-(--browser-chrome-icon)">
                      {result.snippet}
                    </p>
                  ) : null}
                </div>
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 shrink-0 text-(--browser-chrome-icon) hover:text-(--chat-message-text)"
                  aria-label="Open in new tab"
                >
                  <ExternalLink className="size-3" />
                </a>
              </div>
            </div>
          ))}
          {results.length > 5 ? (
            <div className="bg-(--chat-surface-muted) px-3 py-2 text-center text-(--browser-chrome-icon)">
              +{results.length - 5} more results
            </div>
          ) : null}
        </div>
      ) : null}

      {!active && results.length === 0 ? (
        <div className="px-3 py-4 text-center text-(--browser-chrome-icon)">
          No results found
        </div>
      ) : null}
    </div>
  )
}
