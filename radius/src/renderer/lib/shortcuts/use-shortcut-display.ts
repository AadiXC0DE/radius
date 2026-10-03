import { useSyncExternalStore } from 'react'

import { formatShortcutById, type BrowserShortcutId } from '@shared/shortcuts/contracts'
import {
  getShortcutDisplay,
  subscribeKeybindings,
} from './keybindings-state'

export function useShortcutDisplay(id?: BrowserShortcutId): string | null {
  return useSyncExternalStore(
    subscribeKeybindings,
    () => (id ? getShortcutDisplay(id) : null),
    () => (id ? formatShortcutById(id) : null),
  )
}
