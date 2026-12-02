import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Ban,
  Cloud,
  Laptop,
  LoaderCircle,
  Search,
  Shield,
  Sparkles,
  X,
} from 'lucide-react'

import type {
  CloudEnvPlacement,
  CloudEnvReviewDraft,
  CloudEnvReviewItem,
  CloudEnvSaveItem,
  CloudEnvSaveResult,
} from '@shared/cloud-agents/viewer-contracts'

export interface CloudEnvReviewModalProps {
  projectPath: string
  draft: CloudEnvReviewDraft
  /** Optional target VM to bind immediately on save (when switching to a Cloud Mac). */
  targetVmId?: string
  targetVmName?: string
  /** When true, shows a "Skip for now" action that continues the Cloud Mac switch without saving. */
  allowSkip?: boolean
  onSave: (items: CloudEnvSaveItem[]) => Promise<CloudEnvSaveResult>
  onSkip?: () => void
  onClose: () => void
}

type FilterTab = 'all' | 'review' | 'on_proxy' | 'on_machine' | 'omit'

type EditableVarState = {
  placement: CloudEnvPlacement
  hostsText: string
  userModified: boolean
}

function itemKey(item: Pick<CloudEnvReviewItem, 'targetFile' | 'varName'>): string {
  return `${item.targetFile}\u0000${item.varName}`
}

function parseHostsText(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

export function CloudEnvReviewModal({
  draft,
  targetVmName,
  allowSkip = false,
  onSave,
  onSkip,
  onClose,
}: CloudEnvReviewModalProps) {
  const dialogRef = React.useRef<HTMLDivElement | null>(null)
  const [edits, setEdits] = React.useState<Record<string, EditableVarState>>(() => {
    const initial: Record<string, EditableVarState> = {}
    for (const item of draft.items) {
      initial[itemKey(item)] = {
        placement: item.defaultPlacement,
        hostsText: item.allowedHosts.join(', '),
        userModified: false,
      }
    }
    return initial
  })
  const [filter, setFilter] = React.useState<FilterTab>('all')
  const [query, setQuery] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [errorText, setErrorText] = React.useState<string | null>(null)

  React.useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    if (dialog) {
      const firstFocusable = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      ;(firstFocusable ?? dialog).focus()
    }
    return () => {
      previousFocus?.focus?.()
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      if (focusables.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      if (event.shiftKey) {
        if (!dialog.contains(active) || active === first) {
          event.preventDefault()
          last?.focus()
        }
      } else if (!dialog.contains(active) || active === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [onClose, saving])

  const counts = React.useMemo(() => {
    let onProxy = 0
    let onMachine = 0
    let omit = 0
    let needsReview = 0
    for (const item of draft.items) {
      const state = edits[itemKey(item)]
      const placement = state?.placement ?? item.defaultPlacement
      if (placement === 'on_proxy') onProxy += 1
      else if (placement === 'on_machine') onMachine += 1
      else omit += 1
      if (item.needsReview || item.recommendOmit || item.isNew || item.shapeChanged) {
        needsReview += 1
      }
    }
    return { total: draft.items.length, onProxy, onMachine, omit, needsReview }
  }, [draft.items, edits])

  const visibleItems = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return draft.items.filter((item) => {
      const state = edits[itemKey(item)]
      const placement = state?.placement ?? item.defaultPlacement
      if (filter === 'review' && !(item.needsReview || item.recommendOmit || item.isNew || item.shapeChanged)) {
        return false
      }
      if (filter === 'on_proxy' && placement !== 'on_proxy') return false
      if (filter === 'on_machine' && placement !== 'on_machine') return false
      if (filter === 'omit' && placement !== 'omit') return false
      if (q && !item.varName.toLowerCase().includes(q) && !item.targetFile.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [draft.items, edits, filter, query])

  const setPlacement = (item: CloudEnvReviewItem, placement: CloudEnvPlacement) => {
    const key = itemKey(item)
    setEdits((prev) => {
      const existing = prev[key] ?? {
        placement: item.defaultPlacement,
        hostsText: item.allowedHosts.join(', '),
        userModified: false,
      }
      return {
        ...prev,
        [key]: { ...existing, placement, userModified: true },
      }
    })
  }

  const setHostsText = (item: CloudEnvReviewItem, hostsText: string) => {
    const key = itemKey(item)
    setEdits((prev) => {
      const existing = prev[key] ?? {
        placement: item.defaultPlacement,
        hostsText: item.allowedHosts.join(', '),
        userModified: false,
      }
      return {
        ...prev,
        [key]: { ...existing, hostsText, userModified: true },
      }
    })
  }

  const handleSave = async () => {
    setSaving(true)
    setErrorText(null)
    try {
      const saveItems: CloudEnvSaveItem[] = draft.items.map((item) => {
        const state = edits[itemKey(item)]
        const placement = state?.placement ?? item.defaultPlacement
        return {
          targetFile: item.targetFile,
          varName: item.varName,
          placement,
          decisionSource: state?.userModified ? 'user' : item.decisionSource,
          allowedHosts: placement === 'on_proxy' ? parseHostsText(state?.hostsText ?? '') : [],
          shape: item.shape,
          risk: item.risk,
          recommendOmit: item.recommendOmit,
        }
      })
      await onSave(saveItems)
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not save Cloud Environment.')
    } finally {
      setSaving(false)
    }
  }

  const modalNode = (
    <div
      className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Review Cloud Environment variables"
      data-cloud-env-review-modal=""
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#16181d] text-xs text-white/90 shadow-[0_24px_64px_rgba(0,0,0,0.65)] focus:outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Shield size={15} className="shrink-0 text-sky-400" aria-hidden />
              <h2 className="text-sm font-semibold text-white">
                {targetVmName ? `Cloud Environment for ${targetVmName}` : 'Cloud Environment Variables'}
              </h2>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-white/55">
              <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-white/75">{draft.projectKey}</span>
              <span className="inline-flex items-center gap-1">
                <Sparkles size={11} className="text-sky-400" aria-hidden />
                {draft.classifiedCount > 0
                  ? `Classified ${draft.classifiedCount} new${draft.reusedCount > 0 ? ` · ${draft.reusedCount} cached` : ''}`
                  : `All ${draft.reusedCount} cached · 0 Jev calls`}
              </span>
              {draft.degraded ? (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                  Fallback classification — review placements
                </span>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="rounded-lg p-1 text-white/50 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X size={15} aria-hidden />
          </button>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter variables">
            {(
              [
                ['all', `All (${counts.total})`],
                ['review', `Review (${counts.needsReview})`],
                ['on_proxy', `On proxy (${counts.onProxy})`],
                ['on_machine', `On machine (${counts.onMachine})`],
                ['omit', `Omitted (${counts.omit})`],
              ] as Array<[FilterTab, string]>
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={filter === tab}
                onClick={() => setFilter(tab)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors duration-[var(--interaction-duration,80ms)] ${
                  filter === tab
                    ? 'bg-white/14 text-white'
                    : 'text-white/55 hover:bg-white/8 hover:text-white/85'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="relative flex items-center">
            <Search size={12} className="pointer-events-none absolute left-2 text-white/40" aria-hidden />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter vars…"
              aria-label="Filter environment variables"
              className="w-40 rounded-md border border-white/10 bg-white/5 py-1 pl-6 pr-2 text-[11px] text-white placeholder:text-white/35 focus:border-white/25 focus:outline-none"
            />
          </label>
        </div>

        {/* Partial-scan warning banner */}
        {draft.scanWarnings.length > 0 ? (
          <div
            className="flex items-start gap-2 border-b border-amber-400/20 bg-amber-500/10 px-5 py-2 text-[11px] text-amber-200"
            role="status"
          >
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
            <div className="space-y-0.5">
              {draft.scanWarnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          </div>
        ) : null}

        {/* Variable list */}
        <div className="min-h-0 flex-1 divide-y divide-white/8 overflow-y-auto px-5">
          {visibleItems.length === 0 ? (
            <div className="py-10 text-center text-white/45">
              {draft.items.length === 0
                ? 'No local .env files found in this project.'
                : 'No variables match the current filter.'}
            </div>
          ) : (
            visibleItems.map((item) => {
              const key = itemKey(item)
              const state = edits[key]
              const placement = state?.placement ?? item.defaultPlacement
              const hostsText = state?.hostsText ?? item.allowedHosts.join(', ')

              return (
                <div key={key} className="py-3" data-cloud-env-row={item.varName}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate font-mono text-[12px] font-medium text-white">
                        {item.varName}
                      </span>
                      <span className="rounded bg-white/6 px-1.5 py-0.5 font-mono text-[10px] text-white/50">
                        {item.targetFile}
                      </span>
                      {item.isNew ? (
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                          New
                        </span>
                      ) : item.valueChanged ? (
                        <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                          Updated
                        </span>
                      ) : null}
                      {item.recommendOmit && placement !== 'omit' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          <AlertTriangle size={10} aria-hidden />
                          High risk · Recommend omit
                        </span>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.recommendOmit && placement !== 'omit' ? (
                        <button
                          type="button"
                          onClick={() => setPlacement(item, 'omit')}
                          className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-200 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-amber-500/20"
                        >
                          Omit
                        </button>
                      ) : null}

                      <div
                        className="inline-flex rounded-lg border border-white/10 bg-white/5 p-0.5"
                        role="radiogroup"
                        aria-label={`Placement for ${item.varName}`}
                      >
                        {(
                          [
                            ['on_proxy', 'Proxy', Cloud],
                            ['on_machine', 'Machine', Laptop],
                            ['omit', 'Omit', Ban],
                          ] as const
                        ).map(([mode, label, Icon]) => {
                          const active = placement === mode
                          return (
                            <button
                              key={mode}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => setPlacement(item, mode)}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors duration-[var(--interaction-duration,80ms)] ${
                                active
                                  ? mode === 'omit'
                                    ? 'bg-rose-500/25 text-rose-200'
                                    : mode === 'on_proxy'
                                      ? 'bg-sky-500/25 text-sky-100'
                                      : 'bg-white/18 text-white'
                                  : 'text-white/50 hover:text-white/80'
                              }`}
                            >
                              <Icon size={11} aria-hidden />
                              <span>{label}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  {item.reason ? (
                    <p className="mt-1 text-[11px] text-white/45">{item.reason}</p>
                  ) : null}

                  {placement === 'on_proxy' ? (
                    <div className="mt-2 flex items-center gap-2">
                      <span className="shrink-0 text-[10px] uppercase tracking-wide text-white/40">
                        Allowed hosts
                      </span>
                      <input
                        type="text"
                        value={hostsText}
                        onChange={(event) => setHostsText(item, event.target.value)}
                        placeholder="e.g. api.braintrust.dev (comma-separated)"
                        aria-label={`Allowed egress hosts for ${item.varName}`}
                        className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/25 px-2 py-1 font-mono text-[11px] text-white/85 placeholder:text-white/30 focus:border-sky-400/50 focus:outline-none"
                      />
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>

        {/* Error banner */}
        {errorText ? (
          <div className="border-t border-rose-500/25 bg-rose-500/10 px-5 py-2 text-[11px] text-rose-200" role="alert">
            {errorText}
          </div>
        ) : null}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-white/[0.02] px-5 py-3">
          <div className="text-[11px] text-white/50">
            <span>
              {counts.onProxy} on proxy · {counts.onMachine} on machine · {counts.omit} omitted
            </span>
            <span className="ml-2 text-white/35">
              · Saving uploads included values to Cloud Environments, never to the renderer or classifier
            </span>
          </div>

          <div className="flex items-center gap-2">
            {allowSkip && onSkip ? (
              <button
                type="button"
                disabled={saving}
                onClick={onSkip}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-white/70 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/8 hover:text-white disabled:opacity-40"
              >
                Skip for now
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-white/70 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/8 hover:text-white disabled:opacity-40"
              >
                Cancel
              </button>
            )}

            <button
              type="button"
              disabled={saving || draft.items.length === 0}
              onClick={() => { void handleSave() }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-sky-400 disabled:opacity-45"
            >
              {saving ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : null}
              <span>{targetVmName ? 'Save & Connect' : 'Save Environment'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode
}
