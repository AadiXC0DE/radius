import React from 'react'
import {
  DIALOG_PLAYGROUND_SCENARIOS,
  type DialogPlaygroundScenario,
  type DialogPlaygroundVariant,
} from '@shared/dialogs/playground'

const FAMILIES = [...new Set(DIALOG_PLAYGROUND_SCENARIOS.map((entry) => entry.family))]
const VARIANT_LABELS = { default: 'Open preview', stress: 'Long / many', empty: 'Empty list' }

export function PreviewCatalog({ log }: { log: (name: string, detail?: string) => void }) {
  const [query, setQuery] = React.useState('')
  const [scope, setScope] = React.useState('All scopes')
  const [pending, setPending] = React.useState<string | null>(null)
  const [autoCancel, setAutoCancel] = React.useState(false)
  const [lastResult, setLastResult] = React.useState('No preview opened yet.')
  const [tried, setTried] = React.useState<Set<string>>(() => new Set())
  const busy = React.useRef(false)
  const timer = React.useRef<number | undefined>(undefined)
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(timer.current)
      if (busy.current) void window.browserShell?.dialogPlayground?.cancel().catch(() => {})
    }
  }, [])

  const cancel = async () => {
    try {
      const cancelled = await window.browserShell.dialogPlayground.cancel()
      log('preview cancellation requested', cancelled ? 'Dismissal requested. OS file panels must be closed manually.' : 'No preview is pending for this page.')
    } catch (error) {
      log('preview cancellation failed', error instanceof Error ? error.message : String(error))
    }
  }

  const show = async (entry: DialogPlaygroundScenario, variant: DialogPlaygroundVariant) => {
    if (busy.current) return
    busy.current = true
    setPending(entry.id)
    setLastResult(`Waiting for ${entry.title}…`)
    log('preview opened', `${entry.id} · ${variant} · ${entry.scope}`)
    if (autoCancel && entry.scope !== 'System panel') {
      timer.current = window.setTimeout(() => { void cancel() }, 5000)
    }
    try {
      const result = await window.browserShell.dialogPlayground.show({ scenarioId: entry.id, variant })
      const summary = `${entry.title} · ${variant} → ${result.action}${result.selectedCount !== undefined ? ` · ${result.selectedCount} selection(s)` : ''}${result.checked !== undefined ? ` · checkbox=${result.checked}` : ''}`
      log('preview closed', summary)
      if (mounted.current) {
        setLastResult(summary)
        if (result.action !== 'show-failed') setTried((previous) => new Set(previous).add(`${entry.id}:${variant}`))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log('preview failed', message)
      if (mounted.current) setLastResult(message)
    } finally {
      window.clearTimeout(timer.current)
      busy.current = false
      if (mounted.current) setPending(null)
    }
  }

  const normalizedQuery = query.toLowerCase().trim()
  const visible = DIALOG_PLAYGROUND_SCENARIOS.filter((entry) =>
    (scope === 'All scopes' || scope === entry.scope) &&
    `${entry.title} ${entry.id} ${entry.family} ${entry.description}`.toLowerCase().includes(normalizedQuery),
  )
  return (
    <section className="trace-section preview-catalog" aria-labelledby="preview-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Real presentation · synthetic requests</p>
          <h2 id="preview-title">All other dialog families</h2>
        </div>
        <span className="status-chip">{DIALOG_PLAYGROUND_SCENARIOS.length} cases · {tried.size} variants tried</span>
      </div>
      <p className="event-help">
        These call the production presenters, not the operations behind them. Nothing is installed,
        deleted, submitted, or granted; no credentials are accessed. Enter dummy text in sign-in
        fields. File pickers select paths only—no file contents are read or written, and paths are not logged.
      </p>
      <div className="catalog-toolbar">
        <label>Find a prompt<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Permission, certificate, worktree…" /></label>
        <label>Current scope<select value={scope} onChange={(event) => setScope(event.target.value)}>
          {['All scopes', 'Window modal', 'Window popover', 'System panel'].map((label) => <option key={label}>{label}</option>)}
        </select></label>
        <label className="checkbox-row"><input type="checkbox" checked={autoCancel} onChange={(event) => setAutoCancel(event.target.checked)} /> Auto-dismiss after 5s (except file panels)</label>
      </div>
      <div className="preview-result">
        <p role="status">{lastResult}</p>
        <button type="button" disabled={!pending} onClick={() => { void cancel() }}>Cancel pending preview</button>
      </div>
      <p className="event-help">“Tried” records a returned result, not a passing test. Use the checklist below to verify behavior. Unsupported native addons report an error; they are not replaced with a fake web modal.</p>
      {visible.length === 0 ? <p className="event-help">No matching dialogs.</p> : null}
      {FAMILIES.map((family) => {
        const entries = visible.filter((entry) => entry.family === family)
        if (!entries.length) return null
        return (
          <details className="catalog-family" key={`${family}:${normalizedQuery ? 'filtered' : 'all'}:${scope}`} open={normalizedQuery !== '' || scope !== 'All scopes' || family === FAMILIES[0]}>
            <summary>{family}<span>{entries.length} cases</span></summary>
            <div className="catalog-grid">
              {entries.map((entry) => (
                <article className="test-card preview-card" key={entry.id}>
                  <span className="kind-badge">{entry.scope}</span>
                  <h3>{entry.title}</h3>
                  <p>{entry.description}</p>
                  <code className="preview-source">main/features/{entry.source}</code>
                  <div className="preview-actions">
                    {entry.variants.map((variant) => (
                      <button key={variant} type="button" disabled={pending !== null} onClick={() => { void show(entry, variant) }} aria-label={`${VARIANT_LABELS[variant]}: ${entry.title}`}>
                        {tried.has(`${entry.id}:${variant}`) ? '✓ ' : ''}{VARIANT_LABELS[variant]}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </details>
        )
      })}
    </section>
  )
}
