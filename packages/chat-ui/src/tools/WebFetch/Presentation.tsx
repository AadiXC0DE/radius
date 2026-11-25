import * as React from 'react'
import { AlertCircle, Check, ExternalLink, Globe, LoaderCircle } from 'lucide-react'

export interface WebFetchToolPresentationProps {
  active: boolean
  url?: string
  finalUrl?: string
  statusCode?: number
  response?: string
  prompt?: string
  errorMessage?: string
  domain: string
  shimmerStyle?: React.CSSProperties
}

export function WebFetchToolPresentation({
  active,
  url,
  finalUrl,
  statusCode,
  response = '',
  prompt = '',
  errorMessage,
  domain,
  shimmerStyle,
}: WebFetchToolPresentationProps) {
  const responsePreview = React.useMemo(() => {
    if (!response) return ''
    return response.length <= 500 ? response : `${response.substring(0, 500)}...`
  }, [response])

  if (errorMessage) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs dark:border-red-900/50 dark:bg-red-900/20">
        <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
          <AlertCircle className="size-4" />
          <span className="font-medium">Failed to fetch</span>
          <span className="truncate text-red-500 dark:text-red-500">{domain}</span>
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
            <Globe className="size-4 shrink-0 text-blue-500 dark:text-blue-400" />
          )}

          {active ? (
            <span className="flex min-w-0 items-center font-medium" style={shimmerStyle}>
              <span className="shrink-0 text-neutral-500 dark:text-neutral-400">Fetching</span>
              <span className="ml-1 min-w-0 truncate text-neutral-400 dark:text-neutral-500" title={domain}>{domain}</span>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-neutral-800 dark:text-neutral-100">{domain}</span>
              {statusCode ? (
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${
                    statusCode >= 200 && statusCode < 300
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                  }`}
                >
                  {statusCode}
                </span>
              ) : null}
            </span>
          )}
        </div>

        {url && !active ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-neutral-400 hover:text-neutral-600 dark:text-neutral-500 dark:hover:text-neutral-300"
            aria-label="Open in new tab"
          >
            <ExternalLink className="size-3.5" />
          </a>
        ) : null}
      </header>

      {!active && (responsePreview || prompt) ? (
        <div className="space-y-2 px-3 py-2">
          {prompt ? (
            <div className="text-neutral-500 dark:text-neutral-400">
              <span className="font-medium">Prompt:</span> {prompt}
            </div>
          ) : null}
          {responsePreview ? (
            <div className="max-h-48 overflow-auto rounded bg-neutral-50 p-2 whitespace-pre-wrap text-neutral-700 dark:bg-neutral-800/50 dark:text-neutral-200">
              {responsePreview}
            </div>
          ) : null}
        </div>
      ) : null}

      {!active ? (
        <footer className="flex items-center justify-between border-t border-neutral-200 bg-neutral-50 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-800/30">
          <span className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
            {finalUrl && finalUrl !== url ? `Redirected to ${finalUrl}` : url}
          </span>
          <div className="flex shrink-0 items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
            <Check className="size-3.5" />
            <span>Fetched</span>
          </div>
        </footer>
      ) : null}
    </div>
  )
}
