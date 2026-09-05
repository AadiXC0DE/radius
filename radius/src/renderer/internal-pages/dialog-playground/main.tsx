import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'

import { registerInternalPageThemeBootstrap } from '@renderer/lib/internal-pages/theme'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import { installRadiusCoreSurfaceBrowserShellShim } from '@renderer/features/radius-core-surfaces/browser-shell-shim'
import { PreviewCatalog } from './preview-catalog'
import { LifecycleChecks } from './lifecycle-checks'
import './styles.css'

initSentryRenderer()

const EVENT_LOG_STORAGE_KEY = 'radius:dialog-playground:event-log:v1'
const BEFORE_UNLOAD_STORAGE_KEY = 'radius:dialog-playground:beforeunload:v1'
const MAX_EVENT_LOG_ENTRIES = 80

type EventLogEntry = {
  id: string
  at: string
  name: string
  detail?: string
}

type DialogKind = 'alert' | 'confirm' | 'prompt' | 'beforeunload'

const DIALOG_TRACES: Array<{
  kind: DialogKind
  browserTrigger: string
  promptKind: string
  surface: string
  result: string
}> = [
  {
    kind: 'alert',
    browserTrigger: 'window.alert(message)',
    promptKind: 'js-alert',
    surface: 'Alert · OK',
    result: 'Always accepts',
  },
  {
    kind: 'confirm',
    browserTrigger: 'window.confirm(message)',
    promptKind: 'js-confirm',
    surface: 'Confirm · Cancel / OK',
    result: 'boolean',
  },
  {
    kind: 'prompt',
    browserTrigger: 'window.prompt(message, defaultValue)',
    promptKind: 'js-prompt',
    surface: 'Prompt · input / Cancel / OK',
    result: 'string or null',
  },
  {
    kind: 'beforeunload',
    browserTrigger: 'beforeunload + reload, navigation, or close',
    promptKind: 'js-beforeunload',
    surface: 'Leave site? or Reload site?',
    result: 'continue or stay',
  },
]

const LONG_MESSAGE = [
  'This intentionally long message exercises wrapping, vertical bounds, and action-row placement.',
  'It also contains a verylongunbrokenvalue.example.test/path/that/should/not/push/buttons/outside/the/dialog.',
  'Use it while resizing the Radius window and while switching between light and dark appearance.',
].join(' ')

function readStoredLog(): EventLogEntry[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(EVENT_LOG_STORAGE_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((value): EventLogEntry[] => {
      if (!value || typeof value !== 'object') return []
      const entry = value as Partial<EventLogEntry>
      if (typeof entry.id !== 'string' || typeof entry.at !== 'string' || typeof entry.name !== 'string') {
        return []
      }
      return [{
        id: entry.id,
        at: entry.at,
        name: entry.name,
        ...(typeof entry.detail === 'string' ? { detail: entry.detail } : {}),
      }]
    }).slice(-MAX_EVENT_LOG_ENTRIES)
  } catch {
    return []
  }
}

function readBeforeUnloadArmed(): boolean {
  try {
    return sessionStorage.getItem(BEFORE_UNLOAD_STORAGE_KEY) === 'armed'
  } catch {
    return false
  }
}

function persistLog(entries: EventLogEntry[]): void {
  try {
    sessionStorage.setItem(EVENT_LOG_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_EVENT_LOG_ENTRIES)))
  } catch {
    // The playground remains usable if storage is unavailable.
  }
}

function makeLogEntry(name: string, detail?: string): EventLogEntry {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
    }),
    name,
    ...(detail ? { detail } : {}),
  }
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd>{children}</kbd>
}

function DialogPlayground() {
  const [alertMessage, setAlertMessage] = React.useState('This is an alert from the dialog playground.')
  const [confirmMessage, setConfirmMessage] = React.useState('Do you want to continue?')
  const [promptMessage, setPromptMessage] = React.useState('What should Radius call this value?')
  const [promptDefaultValue, setPromptDefaultValue] = React.useState('Example value')
  const [useLongCopy, setUseLongCopy] = React.useState(false)
  const [beforeUnloadArmed, setBeforeUnloadArmed] = React.useState(readBeforeUnloadArmed)
  const [entries, setEntries] = React.useState<EventLogEntry[]>(readStoredLog)
  const eventLogRef = React.useRef<HTMLDivElement | null>(null)

  const appendEvent = React.useCallback((name: string, detail?: string) => {
    const entry = makeLogEntry(name, detail)
    setEntries((current) => [...current, entry].slice(-MAX_EVENT_LOG_ENTRIES))
  }, [])

  const appendEventImmediately = React.useCallback((name: string, detail?: string) => {
    const next = [...readStoredLog(), makeLogEntry(name, detail)].slice(-MAX_EVENT_LOG_ENTRIES)
    persistLog(next)
    setEntries(next)
  }, [])

  React.useEffect(() => {
    appendEvent('Page loaded', `${window.location.protocol}//${window.location.host}`)
  }, [appendEvent])

  React.useEffect(() => {
    persistLog(entries)
  }, [entries])

  React.useEffect(() => {
    eventLogRef.current?.scrollTo({ top: eventLogRef.current.scrollHeight })
  }, [entries])

  React.useEffect(() => {
    try {
      sessionStorage.setItem(
        BEFORE_UNLOAD_STORAGE_KEY,
        beforeUnloadArmed ? 'armed' : 'disarmed',
      )
    } catch {
      // The event handler itself is still sufficient for testing.
    }
    if (!beforeUnloadArmed) return undefined

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      appendEventImmediately('beforeunload fired', 'The browser is deciding whether to leave or reload.')
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [appendEventImmediately, beforeUnloadArmed])

  React.useEffect(() => {
    const onVisibilityChange = () => appendEvent('visibilitychange', document.visibilityState)
    const onPageHide = (event: PageTransitionEvent) => appendEventImmediately('pagehide', `persisted=${event.persisted}`)
    const onPageShow = (event: PageTransitionEvent) => appendEvent('pageshow', `persisted=${event.persisted}`)
    const onFocus = () => appendEvent('window focus')
    const onBlur = () => appendEvent('window blur')
    const onKeyDown = (event: KeyboardEvent) => {
      if (!['Enter', 'Escape', 'Tab', ' '].includes(event.key)) return
      const target = event.target instanceof HTMLElement
        ? event.target.getAttribute('aria-label') || event.target.textContent?.trim() || event.target.tagName
        : 'unknown'
      const modifiers = [
        event.ctrlKey ? 'Control' : '',
        event.altKey ? 'Option' : '',
        event.metaKey ? 'Command' : '',
        event.shiftKey ? 'Shift' : '',
      ].filter(Boolean)
      const key = event.key === ' ' ? 'Space' : event.key
      appendEvent('page keydown', `${modifiers.length > 0 ? `${modifiers.join('+')}+` : ''}${key} · ${target}`)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [appendEvent, appendEventImmediately])

  const messageFor = React.useCallback((message: string) => useLongCopy ? LONG_MESSAGE : message, [useLongCopy])

  const runAlert = () => {
    appendEvent('alert opened')
    window.alert(messageFor(alertMessage))
    appendEvent('alert closed', 'accepted')
  }

  const runConfirm = () => {
    appendEvent('confirm opened')
    const accepted = window.confirm(messageFor(confirmMessage))
    appendEvent('confirm closed', accepted ? 'accepted' : 'cancelled')
  }

  const runPrompt = () => {
    appendEvent('prompt opened', `default=${JSON.stringify(promptDefaultValue)}`)
    const value = window.prompt(messageFor(promptMessage), promptDefaultValue)
    appendEvent('prompt closed', value === null ? 'cancelled' : `accepted · ${JSON.stringify(value)}`)
  }

  const runSequence = () => {
    appendEvent('sequence opened', 'confirm → prompt → alert')
    if (!window.confirm('Continue to the prompt dialog?')) {
      appendEvent('sequence stopped', 'confirm cancelled')
      return
    }
    const value = window.prompt('Enter a value for the final alert.', 'Keyboard test')
    if (value === null) {
      appendEvent('sequence stopped', 'prompt cancelled')
      return
    }
    window.alert(`Sequence complete: ${value}`)
    appendEvent('sequence closed', 'all three dialogs accepted')
  }

  const toggleBeforeUnload = () => {
    const next = !beforeUnloadArmed
    setBeforeUnloadArmed(next)
    appendEvent(next ? 'beforeunload armed' : 'beforeunload disarmed')
  }

  const attemptNavigation = (name: string, action: () => void) => {
    appendEvent(`${name} requested`)
    window.setTimeout(() => appendEvent(`${name} did not unload`, 'The dialog kept this page open.'), 250)
    action()
  }

  const clearLog = () => {
    persistLog([])
    setEntries([])
  }

  return (
    <main className="playground">
      <header className="hero">
        <div>
          <p className="eyebrow">Radius Dev Tools</p>
          <h1>Browser dialog playground</h1>
          <p className="hero-copy">
            Real page dialogs, safe previews of browser prompts, and a keyboard / split-pane
            checklist. Test presentation and input routing without performing the underlying actions.
          </p>
        </div>
        <div className="status-stack" aria-label="Playground status">
          <span className="status-chip">radius://dialog-playground</span>
          <span className={`status-chip ${beforeUnloadArmed ? 'status-chip--armed' : ''}`}>
            beforeunload {beforeUnloadArmed ? 'armed' : 'off'}
          </span>
        </div>
      </header>

      <section className="keyboard-callout" aria-labelledby="keyboard-title">
        <div>
          <p className="eyebrow">Keyboard checks</p>
          <h2 id="keyboard-title">Page dialogs: focus, activation, and cancellation</h2>
        </div>
        <div className="keyboard-grid">
          <span><Key>Tab</Key><Key>⇧ Tab</Key> cycle and wrap inside the dialog</span>
          <span><Key>⌃ Tab</Key><Key>⌃ ⇧ Tab</Key> switch Radius tabs</span>
          <span><Key>Return</Key> accept the primary action</span>
          <span><Key>Space</Key> activate the focused button</span>
          <span><Key>Esc</Key> dismiss alert, cancel, or stay</span>
        </div>
      </section>

      <section className="controls" aria-label="JavaScript dialog controls">
        <article className="test-card">
          <div className="test-card__heading">
            <span className="kind-badge">js-alert</span>
            <h2>Alert</h2>
            <p>One action. The JavaScript call resumes after dismissal.</p>
          </div>
          <label>
            Message
            <input value={alertMessage} onChange={(event) => setAlertMessage(event.target.value)} />
          </label>
          <button type="button" onClick={runAlert}>Open alert</button>
        </article>

        <article className="test-card">
          <div className="test-card__heading">
            <span className="kind-badge">js-confirm</span>
            <h2>Confirm</h2>
            <p>Two actions. The result log records accept or cancel.</p>
          </div>
          <label>
            Message
            <input value={confirmMessage} onChange={(event) => setConfirmMessage(event.target.value)} />
          </label>
          <button type="button" onClick={runConfirm}>Open confirm</button>
        </article>

        <article className="test-card">
          <div className="test-card__heading">
            <span className="kind-badge">js-prompt</span>
            <h2>Prompt</h2>
            <p>Text entry plus accept and cancel paths.</p>
          </div>
          <label>
            Message
            <input value={promptMessage} onChange={(event) => setPromptMessage(event.target.value)} />
          </label>
          <label>
            Default value
            <input value={promptDefaultValue} onChange={(event) => setPromptDefaultValue(event.target.value)} />
          </label>
          <button type="button" onClick={runPrompt}>Open prompt</button>
        </article>

        <article className="test-card test-card--wide">
          <div className="test-card__heading">
            <span className="kind-badge">js-beforeunload</span>
            <h2>Before unload</h2>
            <p>
              Arm the handler first. Reload uses “Reload site?”; navigation and tab/window
              close use “Leave site?”. Custom message text is intentionally ignored by Chromium.
            </p>
          </div>
          <div className="beforeunload-controls">
            <button
              className={beforeUnloadArmed ? 'button--danger' : ''}
              type="button"
              aria-pressed={beforeUnloadArmed}
              onClick={toggleBeforeUnload}
            >
              {beforeUnloadArmed ? 'Disarm beforeunload' : 'Arm beforeunload'}
            </button>
            <button
              type="button"
              disabled={!beforeUnloadArmed}
              onClick={() => attemptNavigation('Reload', () => window.location.reload())}
            >
              Reload page
            </button>
            <button
              type="button"
              disabled={!beforeUnloadArmed}
              onClick={() => attemptNavigation('Navigation', () => window.location.assign('about:blank'))}
            >
              Navigate away
            </button>
            <button
              type="button"
              disabled={!beforeUnloadArmed || window.history.length < 2}
              onClick={() => attemptNavigation('Back navigation', () => window.history.back())}
            >
              Go back
            </button>
          </div>
          <p className="manual-checks">
            Also test the browser-owned paths: <Key>⌘ R</Key> reload, <Key>⌘ W</Key> close tab,
            the tab close button, closing a tab group, closing the window, and quitting Radius.
          </p>
        </article>
      </section>

      <section className="stress-row">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={useLongCopy}
            onChange={(event) => setUseLongCopy(event.target.checked)}
          />
          <span>
            <strong>Use stress-test copy</strong>
            <small>Exercises long wrapping and unbroken text in alert, confirm, and prompt.</small>
          </span>
        </label>
        <button type="button" onClick={runSequence}>Run confirm → prompt → alert</button>
      </section>

      <section className="trace-section" aria-labelledby="trace-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Implementation trace</p>
            <h2 id="trace-title">Web event → prompt request → native surface</h2>
          </div>
          <p>
            All four enter through the active content view’s <code>prompt-request</code> event,
            then resolve back into the blocked page operation.
          </p>
        </div>
        <div className="trace-table" role="table" aria-label="JavaScript dialog trigger map">
          <div className="trace-row trace-row--head" role="row">
            <span role="columnheader">Trigger</span>
            <span role="columnheader">Prompt kind</span>
            <span role="columnheader">Native card</span>
            <span role="columnheader">Page receives</span>
          </div>
          {DIALOG_TRACES.map((trace) => (
            <div className="trace-row" role="row" key={trace.kind}>
              <code role="cell">{trace.browserTrigger}</code>
              <code role="cell">{trace.promptKind}</code>
              <span role="cell">{trace.surface}</span>
              <span role="cell">{trace.result}</span>
            </div>
          ))}
        </div>
        <div className="trace-notes">
          <p>
            <strong>Page scope:</strong> the scrim and card cover only the owning page viewport.
            Radius chrome and other tabs remain available; returning to the owner restores its
            pending dialog.
          </p>
          <p>
            <strong>Shared native module:</strong> worktree create/delete/error and remote-recovery
            dialogs use the same generic card. Bookmark address/new-folder and extension-install
            prompts use specialized cards in that module.
          </p>
          <p>
            <strong>Separate prompt surfaces:</strong> HTTP/proxy auth, security interstitials,
            external protocols, intent pickers, form reposts, permissions, choosers, downloads,
            and PWA install prompts do not use this JavaScript-dialog card.
          </p>
        </div>
      </section>

      <PreviewCatalog log={appendEvent} />
      <LifecycleChecks run={{ alert: runAlert, confirm: runConfirm, prompt: runPrompt }} log={appendEvent} />

      <section className="event-section" aria-labelledby="event-title">
        <div className="section-heading section-heading--compact">
          <div>
            <p className="eyebrow">Live diagnostics</p>
            <h2 id="event-title">Event and result log</h2>
          </div>
          <button type="button" className="button--quiet" onClick={clearLog}>Clear log</button>
        </div>
        <p className="event-help">
          Control-key events are logged at page capture. If a dialog consumes a key correctly,
          that key should not appear here while the dialog is open.
        </p>
        <div className="event-log" ref={eventLogRef} role="log" aria-live="polite">
          {entries.length === 0
            ? <p className="event-log__empty">No events yet.</p>
            : entries.map((entry) => (
                <div className="event-entry" key={entry.id}>
                  <time>{entry.at}</time>
                  <strong>{entry.name}</strong>
                  {entry.detail ? <span>{entry.detail}</span> : null}
                </div>
              ))}
        </div>
      </section>
    </main>
  )
}

registerInternalPageThemeBootstrap()
installRadiusCoreSurfaceBrowserShellShim()

const rootElement = document.getElementById('app')
if (!rootElement) throw new Error('Missing dialog playground app root')
createRoot(rootElement).render(
  <SentryErrorBoundary boundaryName="dialog-playground-internal-page">
    <DialogPlayground />
  </SentryErrorBoundary>,
)
