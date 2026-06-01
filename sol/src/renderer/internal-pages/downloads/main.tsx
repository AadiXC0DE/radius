import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Download, File, Folder, Search, X } from 'lucide-react'

import { DOWNLOADS_PAGE } from '@shared/internal-pages/contracts/downloads'
import type { DownloadRecord } from '@shared/downloads/types'
import { useContentViewPage } from '@renderer/lib/internal-pages/use-content-view-page'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()

document.documentElement.dataset.page = 'downloads'

function getGroupLabel(timestamp: number): string {
  const now = new Date()
  const date = new Date(timestamp)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const dayDiff = Math.floor((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24))
  if (dayDiff === 0) return 'Today'
  if (dayDiff === 1) return 'Yesterday'
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

function toHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).host
  } catch {
    return rawUrl
  }
}

function formatStatus(item: DownloadRecord): string {
  const progressPercent = item.progress.fraction === null
    ? null
    : Math.max(0, Math.min(100, Math.floor(item.progress.fraction * 100)))
  switch (item.state) {
    case 'active':
      return progressPercent === null ? 'Downloading' : `Downloading ${progressPercent}%`
    case 'paused':
      return progressPercent === null ? 'Paused' : `Paused ${progressPercent}%`
    case 'interrupted':
      return 'Interrupted'
    case 'completed':
      return 'Completed'
    case 'cancelled':
      return 'Cancelled'
    default:
      return 'Failed'
  }
}

function DownloadsPage() {
  const [downloadsById, setDownloadsById] = React.useState<Record<string, DownloadRecord>>({})
  const [search, setSearch] = React.useState('')
  const listResponseReceivedRef = React.useRef(false)
  const listRetryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const { post } = useContentViewPage(DOWNLOADS_PAGE, {
    'downloads:list-response': ({ downloads }) => {
      listResponseReceivedRef.current = true
      if (listRetryTimerRef.current !== null) {
        clearTimeout(listRetryTimerRef.current)
        listRetryTimerRef.current = null
      }
      const next: Record<string, DownloadRecord> = {}
      for (const item of downloads) next[item.id] = item
      setDownloadsById(next)
    },
    'downloads:updated': ({ download }) => {
      if (!download || typeof download.id !== 'string') return
      setDownloadsById((prev) => ({ ...prev, [download.id]: download }))
    },
    'downloads:cleared': () => {
      setDownloadsById((prev) => {
        const next: Record<string, DownloadRecord> = {}
        for (const [id, item] of Object.entries(prev)) {
          if (item.state === 'active' || item.state === 'paused') {
            next[id] = item
          }
        }
        return next
      })
    },
    'downloads:removed': ({ id, success }) => {
      if (!success) return
      setDownloadsById((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    },
  })

  React.useEffect(() => {
    let cancelled = false
    let attempts = 0
    listResponseReceivedRef.current = false

    const requestList = () => {
      if (cancelled || listResponseReceivedRef.current) return
      attempts += 1
      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
      post('downloads:ready', {})
      post('downloads:list-request', { requestId })
      if (attempts < 20) {
        listRetryTimerRef.current = setTimeout(requestList, 500)
      }
    }

    requestList()
    return () => {
      cancelled = true
      if (listRetryTimerRef.current !== null) {
        clearTimeout(listRetryTimerRef.current)
        listRetryTimerRef.current = null
      }
    }
  }, [post])

  const items = React.useMemo(() => {
    const all = Object.values(downloadsById).sort((a, b) => b.startedAt - a.startedAt)
    if (!search.trim()) return all
    const needle = search.toLowerCase()
    return all.filter((item) => item.filename.toLowerCase().includes(needle) || item.url.toLowerCase().includes(needle))
  }, [downloadsById, search])

  const grouped = React.useMemo(() => {
    const groups = new Map<string, DownloadRecord[]>()
    for (const item of items) {
      const key = getGroupLabel(item.startedAt)
      const existing = groups.get(key) ?? []
      existing.push(item)
      groups.set(key, existing)
    }
    return Array.from(groups.entries())
  }, [items])

  return (
    <div className="h-full w-full overflow-auto bg-white text-neutral-900 dark:bg-[#1a1a1a] dark:text-neutral-100">
      <div className="w-full px-4 py-4 md:px-6">
        <div className="mb-5 grid grid-cols-[minmax(0,1fr)_minmax(0,500px)_minmax(0,1fr)] items-start gap-3">
          <div className="flex items-center gap-2.5 pt-0.5">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
              <Download className="size-4" />
            </div>
            <h1 className="-translate-y-0.5 text-[24px] font-medium tracking-tight">Download History</h1>
          </div>
          <div className="relative h-8 w-full border-b border-neutral-300 dark:border-neutral-700">
            <Search className="pointer-events-none absolute left-1 top-1/2 size-3.5 -translate-y-1/2 text-neutral-500 dark:text-neutral-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search downloads"
              className="h-full w-full bg-transparent px-1 pl-6 text-[13px] text-neutral-700 outline-none placeholder:text-neutral-500 dark:text-neutral-200 dark:placeholder:text-neutral-500"
            />
          </div>
          <button
            type="button"
            onClick={() => post('downloads:clear', {})}
            data-download-action="clear"
            data-testid="downloads-clear-all"
            className="ml-auto h-8 border-b border-transparent px-1 text-[12px] font-medium text-neutral-600 transition-colors hover:border-neutral-300 hover:text-neutral-900 dark:text-neutral-400 dark:hover:border-neutral-700 dark:hover:text-neutral-100"
          >
            Clear all
          </button>
        </div>

        <div className="mx-auto w-full max-w-[500px]">
          {grouped.length === 0 ? (
            <div className="flex min-h-[55vh] items-center justify-center">
              <div className="w-full rounded-2xl border border-neutral-300/90 bg-white/95 px-6 py-10 text-center shadow-[0_8px_24px_rgba(0,0,0,0.06)] dark:border-neutral-700 dark:bg-[#1f1f1f] dark:shadow-[0_10px_26px_rgba(0,0,0,0.22)]">
                <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                  <Download className="size-4.5" />
                </div>
                <div className="text-[16px] font-medium text-neutral-700 dark:text-neutral-200">No downloads yet</div>
                <p className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">
                  Files you download will appear here.
                </p>
              </div>
            </div>
          ) : (
            grouped.map(([groupName, rows]) => (
              <section key={groupName} className="mb-7">
                <div className="mb-2 text-[10px] font-medium text-neutral-500 dark:text-neutral-400">{groupName}</div>
                <div className="space-y-1.5">
                  {rows.map((item) => (
                    <div
                      key={item.id}
                      data-download-id={item.id}
                      data-download-status={item.status}
                      data-download-state={item.state}
                      data-testid="downloads-row"
                      className="group flex items-start gap-3 rounded-md border border-neutral-300 bg-white px-3 py-2.5 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#1f1f1f] dark:hover:bg-[#252525]"
                    >
                      <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded border border-neutral-300 bg-[#f6f6f6] dark:border-neutral-700 dark:bg-[#242424]">
                        <File className="size-3.5 text-neutral-500 dark:text-neutral-400" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => post('downloads:open', { id: item.id })}
                          data-download-action="open"
                          data-download-id={item.id}
                          data-testid="downloads-row-open"
                          className="block truncate text-left text-[12px] font-medium text-neutral-800 underline-offset-1 hover:underline dark:text-neutral-100"
                        >
                          {item.filename || 'Unknown file'}
                        </button>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                          <span className="truncate">From {toHostname(item.url)}</span>
                          <span className="text-neutral-300 dark:text-neutral-600">-</span>
                          <span>{formatStatus(item)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 pt-0.5 text-neutral-500 opacity-70 transition-opacity group-hover:opacity-100 dark:text-neutral-300">
                        <button
                          type="button"
                          title="Show in folder"
                          onClick={() => post('downloads:show-in-folder', { id: item.id })}
                          data-download-action="show-in-folder"
                          data-download-id={item.id}
                          data-testid="downloads-row-show-in-folder"
                          className="rounded p-1 transition-colors hover:bg-neutral-200 dark:hover:bg-neutral-700"
                        >
                          <Folder className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Remove from history"
                          onClick={() => post('downloads:remove', { id: item.id })}
                          data-download-action="remove"
                          data-download-id={item.id}
                          data-testid="downloads-row-remove"
                          className="rounded p-1 transition-colors hover:bg-neutral-200 dark:hover:bg-neutral-700"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

const appElement = document.getElementById('app')
if (!appElement) {
  throw new Error('Missing #app root for downloads internal page')
}

createRoot(appElement).render(
  <React.StrictMode>
    <SentryErrorBoundary boundaryName="internal-page-downloads">
      <DownloadsPage />
    </SentryErrorBoundary>
  </React.StrictMode>,
)
