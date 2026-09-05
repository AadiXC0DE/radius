import * as React from 'react'
import { MousePointer2 } from 'lucide-react'
import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'
import {
  applicationIconCacheKey,
  ensureApplicationIcon,
  getApplicationIconSnapshot,
  markApplicationIconFailed,
  subscribeApplicationIcon,
} from './application-icon-cache'

export function ComputerUseApplicationIcon({ target, className }: {
  target: BrowserToolTargetInfo
  className?: string
}) {
  const key = applicationIconCacheKey(target)
  const subscribe = React.useCallback((listener: () => void) => subscribeApplicationIcon(key, listener), [key])
  const getSnapshot = React.useCallback(() => getApplicationIconSnapshot(key), [key])
  const iconSrc = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const { applicationId, applicationName } = target
  React.useEffect(() => {
    void ensureApplicationIcon({ applicationId, applicationName })
  }, [applicationId, applicationName])

  if (iconSrc) {
    return (
      <img
        src={iconSrc}
        alt=""
        aria-hidden="true"
        data-browser-activity-icon="application"
        className={`${className ?? ''} rounded-[3px] object-contain`}
        // Match Codex Desktop's native-app optical scale without changing row
        // geometry or cropping app-specific shadows/transparent artwork.
        style={{ opacity: 1, transform: 'scale(1.15)' }}
        onError={() => markApplicationIconFailed(key)}
      />
    )
  }
  if (iconSrc === undefined) {
    // Match browser favicon loading: reserve space, don't flash an error icon.
    return <span aria-hidden="true" data-browser-activity-icon="application-loading" className={className} />
  }
  return <MousePointer2 data-browser-activity-icon="application-fallback" className={className} strokeWidth={1.8} />
}
