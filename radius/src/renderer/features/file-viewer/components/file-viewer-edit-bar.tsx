import * as React from 'react'

interface FileViewerEditBarProps {
  canEdit: boolean
  dirty: boolean
  saving: boolean
  saveError: string | null
  recoveryPath?: string | null
  onDiscard: () => void
  onSave: () => Promise<void>
}

export function FileViewerEditBar({
  canEdit,
  dirty,
  saving,
  saveError,
  recoveryPath,
  onDiscard,
  onSave,
}: FileViewerEditBarProps) {
  if (!canEdit || (!dirty && !saving)) return null

  const status = saving ? 'Saving…' : 'Unsaved changes'

  return (
    <footer
      aria-label="File editing"
      data-file-viewer-edit-bar=""
      className="shrink-0 border-t bg-white dark:bg-neutral-950"
      style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}
    >
      {saveError ? (
        <div role="alert" className="break-words border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          {saveError}
          {recoveryPath ? (
            <p className="mt-1">Recovered version: <span className="select-text break-all font-mono">{recoveryPath}</span></p>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
        <span role="status" className="min-w-0 text-xs text-neutral-500 dark:text-neutral-400">{status}</span>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className="h-7 rounded-md px-2 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800" disabled={!dirty || saving} onClick={onDiscard}>
            Discard
          </button>
          <button type="button" className="h-7 rounded-md bg-neutral-900 px-3 text-xs text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900" title="Save file (⌘S / Ctrl+S)" disabled={!dirty || saving} onClick={() => { void onSave() }}>
            Save
          </button>
        </div>
      </div>
    </footer>
  )
}
