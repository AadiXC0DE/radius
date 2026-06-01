// Tiny address-bar indicator that renders only while a permission prompt
// is pending. Mirrors Safari's "site settings" button: a small sliders icon
// inside the URL field. The native NSPopover anchors to this button via
// the `registerAnchor` callback wired up by `usePermissionPrompts`.

import * as React from 'react'
import { SlidersHorizontal } from 'lucide-react'

import type { PendingPermissionPrompt } from '@renderer/features/permissions/use-permission-prompts'
import Tooltip from '@renderer/components/native-tooltip'

interface PermissionIndicatorButtonProps {
  pending: PendingPermissionPrompt
  registerAnchor: (rect: DOMRect | null) => void
}

export default function PermissionIndicatorButton({
  pending,
  registerAnchor,
}: PermissionIndicatorButtonProps) {
  const ref = React.useRef<HTMLButtonElement | null>(null)

  // Report the rect synchronously after layout so the popover anchors
  // correctly on the same paint that introduced the icon. We re-measure
  // when the pending prompt's identity changes (kind/host) in case the
  // indicator was already mounted for a different request.
  React.useLayoutEffect(() => {
    const node = ref.current
    if (!node) {
      registerAnchor(null)
      return
    }
    registerAnchor(node.getBoundingClientRect())
    return () => {
      registerAnchor(null)
    }
  }, [pending.kind, pending.host, registerAnchor])

  return (
    <Tooltip
      title={`${pending.host} is requesting ${pending.kind} access`}
    >
      <button
        type="button"
        ref={ref}
        aria-label={`${pending.kind} permission requested for ${pending.host}`}
        className="flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-transparent text-[var(--theme-fg-muted)] transition-colors hover:bg-[var(--browser-chrome-hover-bg)] hover:text-[var(--theme-fg-primary)]"
        onMouseDown={(event) => {
          // Don't steal focus from the address bar input when the user
          // clicks the indicator (matches the dev-tools button below).
          event.preventDefault()
          event.stopPropagation()
        }}
        // The button itself isn't interactive — the NSPopover is the
        // source of truth for the user's response. Clicking does nothing
        // (the popover is already open). We still render as a real button
        // so VoiceOver picks up the aria-label.
      >
        <SlidersHorizontal className="size-[14px]" />
      </button>
    </Tooltip>
  )
}
