import * as React from 'react'
import { ChevronDown } from 'lucide-react'

export interface BashExploreToolPresentationProps {
  active: boolean
  description: string
  target?: string
  command?: string
  output?: string
}

const COLLAPSED_LINES = 3

export function BashExploreToolPresentation({
  active,
  description,
  target,
  command = '',
  output = '',
}: BashExploreToolPresentationProps) {
  const [expanded, setExpanded] = React.useState(false)

  const outputLines = React.useMemo(
    () => (output ? output.split('\n').filter((line) => line.trim()) : []),
    [output]
  )
  const needsCollapse = outputLines.length > COLLAPSED_LINES
  const visibleLines = expanded ? outputLines : outputLines.slice(0, COLLAPSED_LINES)
  const hiddenLines = outputLines.length - COLLAPSED_LINES

  if (active) {
    return (
      <div className="flex items-center gap-1.5 text-[10px]">
        <span className="text-neutral-500">$_</span>
        <span className="font-medium text-neutral-400">{description}</span>
        {target ? (
          <span className="truncate font-mono text-neutral-500" title={command}>
            {target}
          </span>
        ) : null}
      </div>
    )
  }

  return (
    <details className="group bg-transparent" style={{ backgroundColor: 'transparent' }}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 bg-transparent text-[10px] hover:bg-transparent focus:outline-none focus-visible:outline-none">
        <span className="text-neutral-500">$_</span>
        <span className="font-medium text-neutral-500">{description}</span>
        {target ? (
          <span className="truncate font-mono text-neutral-400" title={command}>
            {target}
          </span>
        ) : null}
        {outputLines.length > 0 ? (
          <span className="text-[9px] text-neutral-500">
            ({outputLines.length} {outputLines.length === 1 ? 'line' : 'lines'})
          </span>
        ) : null}
      </summary>

      {output ? (
        <div className="mt-1.5 ml-4 overflow-hidden rounded border border-neutral-700 bg-neutral-900 text-[9px]">
          <div className="truncate border-b border-neutral-700 px-2 py-1 font-mono text-neutral-400">
            <span className="text-neutral-500">$</span> {command}
          </div>

          <div className="space-y-0.5 px-2 py-1.5 font-mono text-neutral-300">
            {visibleLines.map((line, index) => (
              <div key={index} className="break-all whitespace-pre-wrap leading-4">
                {line}
              </div>
            ))}
          </div>

          {needsCollapse && !expanded ? (
            <button
              onClick={(event) => {
                event.stopPropagation()
                setExpanded(true)
              }}
              className="flex w-full cursor-pointer items-center justify-center gap-1 border-t border-neutral-700 py-1 text-[9px] text-neutral-500 transition-colors hover:bg-neutral-800 hover:text-neutral-300"
            >
              <span>{hiddenLines} more lines</span>
              <ChevronDown className="size-2.5" />
            </button>
          ) : null}

          {expanded && needsCollapse ? (
            <button
              onClick={(event) => {
                event.stopPropagation()
                setExpanded(false)
              }}
              className="flex w-full cursor-pointer items-center justify-center gap-1 border-t border-neutral-700 py-1 text-[9px] text-neutral-500 transition-colors hover:bg-neutral-800 hover:text-neutral-300"
            >
              <ChevronDown className="size-2.5 rotate-180" />
            </button>
          ) : null}
        </div>
      ) : null}
    </details>
  )
}
