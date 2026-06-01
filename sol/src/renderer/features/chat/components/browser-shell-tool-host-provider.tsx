/**
 * BrowserShellToolHostProvider — minimal `ToolHostContext` value for the
 * browser shell renderer.
 *
 * The browser shell has no native "open in editor" affordance and ships
 * without inspector-specific navigate/screenshot views. It wires the
 * permission approval flow:
 * `onPermissionReply` forwards the user's choice through the chat
 * preload bridge so each runner's permission router receives it.
 */

import * as React from 'react'

// Subpath imports keep the renderer bundle scoped to the tools area; the
// chat-ui root barrel is reserved for cross-cutting starter symbols.
import { ToolHostProvider, type ToolHostContextValue } from '@inspector/chat-ui/tools'
import { shimmerTextStyles } from '@inspector/chat-ui/styles'

interface BrowserShellToolHostProviderProps {
  isStreaming: boolean
  onPlanReply?: ToolHostContextValue['onPlanReply']
  onPlanDismiss?: ToolHostContextValue['onPlanDismiss']
  children: React.ReactNode
}

export function BrowserShellToolHostProvider({
  isStreaming,
  onPlanReply,
  onPlanDismiss,
  children,
}: BrowserShellToolHostProviderProps) {
  const onPermissionReply = React.useCallback<
    NonNullable<ToolHostContextValue['onPermissionReply']>
  >((payload) => {
    window.browserShell?.chatPermissionReply?.(payload)
  }, [])

  const value = React.useMemo<ToolHostContextValue>(
    () => ({
      isGlobalStreaming: isStreaming,
      shimmerStyle: shimmerTextStyles,
      pendingMcpToolCalls: [],
      approvalMode: 'run_everything',
      onPermissionReply,
      onPlanReply,
      onPlanDismiss,
    }),
    [
      isStreaming,
      onPermissionReply,
      onPlanDismiss,
      onPlanReply,
    ],
  )

  return <ToolHostProvider value={value}>{children}</ToolHostProvider>
}
