import * as React from 'react'
import { useToolHostContext } from './ToolHostContext'

/** Shared by terminal, read, search, and list views of a native command. */
export function CommandOutputArchive({ payload }: { payload: unknown }) {
  const { openInEditor, renderOpenInEditor } = useToolHostContext()
  if (!payload || typeof payload !== 'object') return null
  const success = (payload as { result?: { success?: {
    outputArchive?: { path?: unknown; bytes?: unknown }; outputArchiveUnavailable?: boolean
  } } }).result?.success
  const archive = success?.outputArchive
  if (typeof archive?.path !== 'string' || typeof archive.bytes !== 'number') {
    return success?.outputArchiveUnavailable
      ? <p className="pl-6 text-xs text-neutral-500">Large output was not archived. Saved history may contain only a preview.</p>
      : null
  }
  const label = `Open saved output (${Math.ceil(archive.bytes / 1024)} KiB)`
  return <div className="pl-6 text-xs text-neutral-500" data-command-output-archive="true">
    {renderOpenInEditor
      ? renderOpenInEditor(archive.path, { size: 'sm', showLabel: true, children: label })
      : openInEditor
        ? <button type="button" className="underline" onClick={() => openInEditor(archive.path as string)}>{label}</button>
        : <span title={archive.path}>Saved output ({Math.ceil(archive.bytes / 1024)} KiB)</span>}
  </div>
}
