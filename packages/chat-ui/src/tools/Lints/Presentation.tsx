import * as React from 'react'
import { AlertCircle } from 'lucide-react'

export interface LintsToolPresentationProps {
  active: boolean
  pathDisplay: string
  totalDiagnostics?: number
  title?: string
  shimmerStyle?: React.CSSProperties
}

export function LintsToolPresentation({
  active,
  pathDisplay,
  totalDiagnostics = 0,
  title = active ? 'Reading lints' : 'Read Lints',
  shimmerStyle,
}: LintsToolPresentationProps) {
  const hasIssues = totalDiagnostics > 0

  return (
    <div className="flex items-center gap-1.5 text-xs text-(--browser-chrome-icon)">
      {active ? (
        <span style={shimmerStyle}>
          <span className="text-(--chat-browser-accent)">{title}</span>
          <span className="text-(--browser-chrome-icon)"> {pathDisplay}</span>
        </span>
      ) : (
        <>
          {hasIssues ? <AlertCircle className="size-3.5 text-amber-500" /> : null}
          <span className="text-(--browser-chrome-icon)">{title}</span>
          <span className="text-(--browser-chrome-icon)">{pathDisplay}</span>
          <span className="text-(--browser-chrome-icon)">
            {hasIssues ? `${totalDiagnostics} error${totalDiagnostics !== 1 ? 's' : ''}` : 'No errors'}
          </span>
        </>
      )}
    </div>
  )
}
