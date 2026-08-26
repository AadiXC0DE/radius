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
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs dark:border-red-900/50 dark:bg-red-900/20">
        <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
          <AlertCircle className="size-4" />
          <span className="font-medium">Search failed</span>
          {query ? <span className="text-red-500 dark:text-red-500">"{query}"</span> : null}
        </div>
        <p className="mt-2 text-red-500 dark:text-red-400">{errorMessage}</p>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-lg border border-neutral-300 bg-white text-xs dark:border-neutral-700 dark:bg-neutral-900">
      <header className="flex items-center justify-between border-b border-neutral-200 px-3 py-2 dark:border-neutral-700">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {active ? (
            <LoaderCircle className="size-4 shrink-0 animate-spin text-neutral-400" />
          ) : (
            <Globe className="size-4 shrink-0 text-violet-500 dark:text-violet-400" />
          )}

          {active ? (
            <span className="font-medium" style={shimmerStyle}>
              <span className="text-neutral-500 dark:text-neutral-400">Searching</span>
              {query ? <span className="ml-1 text-neutral-400 dark:text-neutral-500">"{query}"</span> : null}
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2">
              <span className="font-medium text-neutral-800 dark:text-neutral-100">Searched</span>
              {query ? <span className="truncate text-neutral-500 dark:text-neutral-400">"{query}"</span> : null}
            </span>
          )}
        </div>

        {!active && totalResults > 0 ? (
          <span className="shrink-0 text-[10px] text-neutral-400 dark:text-neutral-500">
            {totalResults} {totalResults === 1 ? 'result' : 'results'}
          </span>
        ) : null}
      </header>

      {!active && results.length > 0 ? (
        <div className="max-h-64 divide-y divide-neutral-100 overflow-auto dark:divide-neutral-800">
          {results.slice(0, 5).map((result, idx) => (
            <div key={`${result.url}-${idx}`} className="px-3 py-2 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <a
                    href={result.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="line-clamp-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {result.title || 'Untitled'}
                  </a>
                  <div className="mt-0.5 truncate text-[9px] text-emerald-600 dark:text-emerald-400">
                    {getDomain(result.url)}
                  </div>
                  {result.snippet ? (
                    <p className="mt-1 line-clamp-2 leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {result.snippet}
                    </p>
                  ) : null}
                </div>
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 shrink-0 text-neutral-400 hover:text-neutral-600 dark:text-neutral-500 dark:hover:text-neutral-300"
                  aria-label="Open in new tab"
                >
                  <ExternalLink className="size-3" />
                </a>
              </div>
            </div>
          ))}
          {results.length > 5 ? (
            <div className="bg-neutral-50 px-3 py-2 text-center text-neutral-500 dark:bg-neutral-800/30 dark:text-neutral-400">
              +{results.length - 5} more results
            </div>
          ) : null}
        </div>
      ) : null}

      {!active && results.length === 0 ? (
        <div className="px-3 py-4 text-center text-neutral-500 dark:text-neutral-400">
          No results found
        </div>
      ) : null}
    </div>
  )
}
