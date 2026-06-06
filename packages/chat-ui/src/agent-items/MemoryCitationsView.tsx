import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import type { AgentMemoryCitation, AgentMemoryCitationEntry } from '@inspector/chat-core'

import { useToolHostContext } from '../tools/ToolHostContext'

export interface MemoryCitationsViewProps {
  citation?: AgentMemoryCitation | null
}

const summaryClassName = [
  'inline-flex cursor-pointer cursor-interaction list-none items-center gap-1.5 rounded-md px-1 py-0.5',
  'marker:hidden hover:bg-[var(--browser-chrome-hover-bg)]',
  '[&::-webkit-details-marker]:hidden',
].join(' ')

const interactiveRowClassName = [
  'block w-full cursor-pointer cursor-interaction rounded-md px-2 py-1.5 text-left',
  'no-underline! hover:bg-[var(--browser-chrome-hover-bg)] hover:no-underline',
].join(' ')

const staticRowClassName = [
  'block w-full rounded-md px-2 py-1.5 text-left',
  'hover:bg-[var(--browser-chrome-hover-bg)]',
].join(' ')

const pathClassName = 'min-w-0 truncate text-(--theme-fg-primary)'
const lineClassName = 'shrink-0 text-(--theme-fg-disabled)'
const noteClassName = 'line-clamp-2 text-(--theme-fg-muted)'

export function MemoryCitationsView({ citation }: MemoryCitationsViewProps) {
  const { renderOpenInEditor, workspacePath } = useToolHostContext()
  const entries = React.useMemo(
    () => citation?.entries.filter(isRenderableCitationEntry) ?? [],
    [citation?.entries],
  )

  if (entries.length === 0) return null

  const basePath = citation?.basePath?.trim() || workspacePath
  const summary = `${entries.length} memory citation${entries.length === 1 ? '' : 's'}`

  return (
    <details
      data-memory-citations=""
      className="group mt-3 text-xs text-(--theme-fg-muted)"
    >
      <summary className={summaryClassName}>
        <ChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" />
        <span>{summary}</span>
      </summary>
      <ol className="mt-2 flex flex-col gap-1">
        {entries.map((entry, index) => {
          const displayPath = normalizeDisplayPath(entry.path)
          const line = lineLabel(entry)
          const row = (
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className={pathClassName}>
                  {displayPath}
                </span>
                <span className={lineClassName}>
                  {line}
                </span>
              </span>
              {entry.note.trim().length > 0 ? (
                <span className={noteClassName}>
                  {entry.note.trim()}
                </span>
              ) : null}
            </span>
          )
          const key = `${entry.path}:${entry.lineStart}-${entry.lineEnd}:${index}`

          return (
            <li key={key} data-memory-citation-row="">
              {renderOpenInEditor
                ? renderOpenInEditor(resolveCitationPath(entry.path), {
                    workspacePath: basePath,
                    variant: 'link',
                    className: interactiveRowClassName,
                    children: row,
                  })
                : (
                    <div
                      className={staticRowClassName}
                      title={`${displayPath}, ${line}`}
                    >
                      {row}
                    </div>
                  )}
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function isRenderableCitationEntry(entry: AgentMemoryCitationEntry): boolean {
  return entry.path.trim().length > 0
    && Number.isFinite(entry.lineStart)
    && Number.isFinite(entry.lineEnd)
}

function normalizeDisplayPath(path: string): string {
  return path.trim()
}

function resolveCitationPath(path: string): string {
  return path.trim()
}

function lineLabel(entry: AgentMemoryCitationEntry): string {
  return entry.lineStart === entry.lineEnd
    ? `line ${entry.lineStart}`
    : `lines ${entry.lineStart}-${entry.lineEnd}`
}
