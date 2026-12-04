import * as React from 'react'
import { Hand, Lock, PenLine, ShieldCheck, ShieldOff, ShieldQuestion } from 'lucide-react'

import type { ChatInputPermissionOption } from '@inspector/chat-ui'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'

import { runtimeCatalogForProvider } from './browser-shell-runtime-provider-data'

/**
 * Composer permission-mode options, ids matching `BrowserShellPermissionMode`.
 * Shared by the chat surface and the internal chat page composer.
 */
export const BROWSER_SHELL_CHAT_PERMISSION_OPTIONS: ReadonlyArray<ChatInputPermissionOption> = [
  {
    id: 'default',
    label: 'Default permissions',
    description: 'Use the agent’s standard approval policy.',
    shortLabel: 'Default',
    icon: <Hand className="size-3.5" strokeWidth={1.8} />,
  },
  {
    id: 'ask',
    label: 'Ask every time',
    description: 'Ask before running tools.',
    shortLabel: 'Ask',
    icon: <ShieldQuestion className="size-3.5" strokeWidth={1.8} />,
  },
  {
    id: 'auto-approve',
    label: 'Auto approve',
    description: 'Automatically approve tool requests.',
    shortLabel: 'Auto',
    icon: <ShieldCheck className="size-3.5" strokeWidth={1.8} />,
  },
  {
    id: 'bypass',
    label: 'Full access',
    shortLabel: 'Full access',
    description: 'Skip permission checks for this chat.',
    tone: 'warning',
    icon: <ShieldOff className="size-3.5" strokeWidth={1.8} />,
  },
]

/**
 * Permission options for a specific harness: modes the provider's runtime
 * catalog declares unsupported (`permissions.unsupportedModes`) render
 * disabled with a hover explanation. The declaration lives on the catalog —
 * host code branches only on it, never on provider identity, so extension
 * harnesses get a correct selector for free.
 */
export function permissionOptionsForRuntimeProvider(
  provider: string | undefined,
): ReadonlyArray<ChatInputPermissionOption> {
  const catalog = runtimeCatalogForProvider(provider as BrowserShellRuntimeProvider | undefined)
  const unsupported = new Set<string>(catalog?.permissions?.unsupportedModes ?? [])
  if (provider === 'antigravity') {
    return [
      {
        id: 'default', label: 'Supervised', description: 'Ask before commands and file changes.',
        icon: <Lock className="size-3.5" strokeWidth={1.8} />,
      },
      {
        id: 'auto-accept-edits', label: 'Auto-accept edits', description: 'Approve edits in this workspace and ask before other actions.',
        icon: <PenLine className="size-3.5" strokeWidth={1.8} />,
      },
      ...(catalog && !unsupported.has('auto-approve') ? [{
        id: 'auto-approve', label: 'Auto', description: 'Antigravity approves routine actions and may still ask.',
        icon: <ShieldCheck className="size-3.5" strokeWidth={1.8} />,
      }] : []),
      {
        id: 'bypass', label: 'Full access', description: 'Allow commands and edits without approval prompts.',
        tone: 'warning',
        icon: <ShieldOff className="size-3.5" strokeWidth={1.8} />,
      },
    ]
  }
  if (unsupported.size === 0) return BROWSER_SHELL_CHAT_PERMISSION_OPTIONS
  const reason = `${catalog?.label ?? 'This provider'} SDK does not support this mode. `
    + 'Switch to default permissions or auto approve to get started.'
  return BROWSER_SHELL_CHAT_PERMISSION_OPTIONS.map((option) =>
    unsupported.has(option.id)
      ? { ...option, disabled: true, disabledReason: reason }
      : option,
  )
}
