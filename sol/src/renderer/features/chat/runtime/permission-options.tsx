import * as React from 'react'
import { Hand, ShieldCheck, ShieldOff, ShieldQuestion } from 'lucide-react'

import type { ChatInputPermissionOption } from '@inspector/chat-ui'

/**
 * Composer permission-mode options, ids matching `BrowserShellPermissionMode`.
 * Shared by the chat surface and the internal chat page composer.
 */
export const BROWSER_SHELL_CHAT_PERMISSION_OPTIONS: ReadonlyArray<ChatInputPermissionOption> = [
  {
    id: 'default',
    label: 'Default permissions',
    shortLabel: 'Default',
    icon: <Hand className="size-3.5" strokeWidth={1.8} />,
  },
  {
    id: 'ask',
    label: 'Ask every time',
    shortLabel: 'Ask',
    icon: <ShieldQuestion className="size-3.5" strokeWidth={1.8} />,
  },
  {
    id: 'auto-approve',
    label: 'Auto approve',
    shortLabel: 'Auto',
    icon: <ShieldCheck className="size-3.5" strokeWidth={1.8} />,
  },
  {
    id: 'bypass',
    label: 'Bypass permissions',
    shortLabel: 'Bypass',
    icon: <ShieldOff className="size-3.5" strokeWidth={1.8} />,
  },
]
