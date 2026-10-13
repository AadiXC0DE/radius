import React from 'react'
import { parseEnvironmentPaste, type EnvironmentEntry } from './environment-paste'

export function EnvironmentVariableForm({ onAdd, onCancel }: {
  onAdd: (entries: EnvironmentEntry[], secret: boolean) => void
  onCancel: () => void
}) {
  const [name, setName] = React.useState('')
  const [value, setValue] = React.useState('')
  const [secret, setSecret] = React.useState(true)
  const [pasteError, setPasteError] = React.useState<string | null>(null)
  const helpId = React.useId()

  const pasteEnvironment = (event: React.ClipboardEvent<HTMLInputElement>, field: 'name' | 'value') => {
    // A single value can itself contain "=" (tokens, URLs, etc.). Only treat
    // that as an assignment in the Name field or an entirely unnamed entry.
    const result = parseEnvironmentPaste(event.clipboardData.getData('text/plain'), field === 'name' || !name.trim())
    if (result.kind === 'text') {
      setPasteError(null)
      return
    }
    event.preventDefault()
    if (result.kind === 'error') {
      setPasteError(result.message)
      return
    }
    onAdd(result.entries, secret)
  }

  return (
    <div className="project-settings__card project-settings__editor-card">
      <label>
        <span>Name</span>
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)}
          onPaste={(event) => pasteEnvironment(event, 'name')} aria-describedby={helpId} placeholder="API_KEY" />
      </label>
      <label>
        <span>Value</span>
        <input value={value} onChange={(event) => setValue(event.target.value)} type={secret ? 'password' : 'text'}
          onPaste={(event) => pasteEnvironment(event, 'value')} aria-describedby={helpId} placeholder="Value" />
      </label>
      <label className="project-settings__checkbox">
        <input checked={secret} onChange={(event) => setSecret(event.target.checked)} type="checkbox" />
        Hide value by default
      </label>
      <p id={helpId} className="project-settings__env-paste-help">
        Paste .env contents into either field to import variables. Matching names are updated.
      </p>
      {pasteError ? <p className="project-settings__env-paste-error" role="alert">{pasteError}</p> : null}
      <div className="project-settings__form-actions">
        <button className="project-settings__button" type="button" onClick={onCancel}>Cancel</button>
        <button className="project-settings__button project-settings__button--primary" disabled={!name.trim()} type="button"
          onClick={() => onAdd([{ name: name.trim(), value }], secret)}>Add variable</button>
      </div>
    </div>
  )
}
