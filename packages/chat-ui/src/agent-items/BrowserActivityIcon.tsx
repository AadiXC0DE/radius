import * as React from 'react'
import { Globe } from 'lucide-react'
import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'

import { useToolHostContext } from '../tools/ToolHostContext'

export function BrowserActivityIcon({
  target,
  className,
  strokeWidth = 1.8,
}: {
  target?: BrowserToolTargetInfo
  className?: string
  strokeWidth?: number
}) {
  const { renderBrowserActivityIcon } = useToolHostContext()
  const hostIcon = target && renderBrowserActivityIcon?.({ target, className })
  return hostIcon ?? (
    <Globe
      data-browser-activity-icon="fallback"
      className={className}
      strokeWidth={strokeWidth}
    />
  )
}
