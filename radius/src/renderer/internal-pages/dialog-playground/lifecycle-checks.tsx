import React from 'react'

const CHECKS = [
  ['Dismissal', 'Try every button, Escape, Return, Space, and the close control. Outside clicks must not accept a confirmation.'],
  ['Keyboard focus', 'Tab and Shift+Tab should have visible, predictable focus. Check text selection, copy/paste, arrow keys, and IME composition in prompts.'],
  ['Two split panes', 'Open this playground in both panes. Trigger a JavaScript dialog in each. Click the other pane and type in its probe; Return or Escape must affect only the focused owner.'],
  ['Browser chrome', 'With a page dialog open, use the omnibox, sidebar, and Control+Tab / Control+Shift+Tab. Returning to its tab restores the pending dialog.'],
  ['Background owner', 'Schedule a dialog below, then focus the other pane or switch tabs before it fires. It must not steal keyboard input from the focused surface.'],
  ['Owner lifecycle', 'While a dialog is pending, navigate or close its owner, separate/merge the split, and move the tab to another window. Look for stale scrims and orphaned dialogs.'],
  ['Resize and appearance', 'Try narrow splits, small windows, fullscreen, light/dark appearance, long text, empty lists, and many chooser entries. Buttons must remain reachable.'],
  ['Window boundaries', 'Use two Radius windows and switch apps. A window-modal preview may block its own window, not an unrelated one. Verify focus returns after dismissal.'],
  ['Beforeunload', 'Arm both split panes. Test reload, navigation, tab/group/window close and quit. Cancel must keep the intended pages open; accept must continue exactly once.'],
  ['Repeat and cleanup', 'Repeat accept/cancel rapidly, run the JS sequence, and auto-dismiss previews. Confirm that no duplicate response, stale overlay, or stuck focus remains.'],
] as const

export function LifecycleChecks({ run, log }: {
  run: Record<'alert' | 'confirm' | 'prompt', () => void>
  log: (name: string, detail?: string) => void
}) {
  const [kind, setKind] = React.useState<'alert' | 'confirm' | 'prompt'>('alert')
  const [scheduled, setScheduled] = React.useState(false)
  const [checked, setChecked] = React.useState<Set<string>>(() => new Set())
  const timer = React.useRef<number | undefined>(undefined)
  React.useEffect(() => () => window.clearTimeout(timer.current), [])

  const schedule = () => {
    window.clearTimeout(timer.current)
    setScheduled(true)
    log('delayed dialog scheduled', `${kind} in about 5 seconds; focus another surface now`)
    timer.current = window.setTimeout(() => {
      setScheduled(false)
      run[kind]()
    }, 5000)
  }
  return (
    <section className="trace-section" aria-labelledby="lifecycle-title">
      <div className="section-heading">
        <div><p className="eyebrow">Split panes · keyboard · teardown</p><h2 id="lifecycle-title">Interaction and lifecycle checklist</h2></div>
        <span className="status-chip">{checked.size}/{CHECKS.length} checked this visit</span>
      </div>
      <div className="scope-notes">
        <p><strong>Page dialogs:</strong> the four JavaScript dialogs above are page-scoped. Other panes and browser chrome stay interactive.</p>
        <p><strong>Window modals:</strong> the catalog labels current production behavior. Many still block the owning window; tab switching is not a universal expectation for these.</p>
        <p><strong>Popovers / system panels:</strong> check blur, Escape, placement and focus return. Permission previews use a synthetic toolbar anchor; file panels use OS controls and must be dismissed there.</p>
      </div>
      <div className="catalog-toolbar lifecycle-tools">
        <label>Delayed page dialog<select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
          <option value="alert">Alert</option><option value="confirm">Confirm</option><option value="prompt">Prompt</option>
        </select></label>
        <button type="button" disabled={scheduled} onClick={schedule}>Open in 5 seconds</button>
        <button type="button" disabled={!scheduled} onClick={() => { window.clearTimeout(timer.current); setScheduled(false); log('delayed dialog cancelled') }}>Cancel timer</button>
        <span role="status">{scheduled ? 'Scheduled — switch panes or tabs now.' : 'No delayed dialog pending.'}</span>
      </div>
      <label className="input-probe">Other-pane input probe
        <input placeholder="Type here while the other pane has a dialog…" onFocus={() => log('input probe focused')} onInput={() => log('input probe received input', 'Text is not logged.')} />
      </label>
      <div className="lifecycle-checklist">
        {CHECKS.map(([title, detail]) => (
          <label className="checkbox-row" key={title}>
            <input type="checkbox" checked={checked.has(title)} onChange={(event) => {
              const complete = event.target.checked
              setChecked((previous) => { const next = new Set(previous); if (complete) next.add(title); else next.delete(title); return next })
              log('manual check', `${title}: ${complete ? 'checked' : 'unchecked'}`)
            }} />
            <span><strong>{title}</strong><small>{detail}</small></span>
          </label>
        ))}
      </div>
      <details className="catalog-family manual-only">
        <summary>Integration tests that are intentionally not simulated</summary>
        <p>Real camera/microphone/screen-recording OS grants, Keychain unlock, passkeys/WebAuthn, hardware discovery and certificate authentication need a controlled test profile and real integration flow. Previewing the Radius card does not verify those permissions or network handshakes.</p>
        <p>Also check actual extension/PWA installation, external-app launch, download decisions, bookmark/worktree changes, print dialogs, and browser/OS file operations with disposable test data. The playground never runs these operations. Chooser hot-plug updates and permission anchoring during real navigation remain integration checks.</p>
      </details>
    </section>
  )
}
