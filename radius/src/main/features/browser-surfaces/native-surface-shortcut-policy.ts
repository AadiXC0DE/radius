import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import {
  closeNativeBrowserSurfaceForWindow,
  type ActiveNativeBrowserSurface,
} from '@main/features/browser-surfaces/native-surface-coordinator'

export interface NativeSurfaceShortcutPolicyOptions {
  source?: 'keyboard' | 'menu'
}

type NativeSurfaceShortcutDisposition = 'allow' | 'block' | 'preempt'

function getNativeSurfaceShortcutDisposition(
  id: BrowserShortcutId,
  surface: ActiveNativeBrowserSurface | null,
  options: NativeSurfaceShortcutPolicyOptions,
): NativeSurfaceShortcutDisposition {
  if (!surface || options.source === 'menu') return 'allow'
  if (surface.kind === 'tab-switcher') return 'block'
  if (surface.kind === 'omnibar') {
    return id === 'address-bar.focus' ? 'allow' : 'preempt'
  }
  return 'allow'
}

export function applyNativeSurfaceShortcutPolicy(
  id: BrowserShortcutId,
  surface: ActiveNativeBrowserSurface | null,
  options: NativeSurfaceShortcutPolicyOptions,
): boolean {
  const disposition = getNativeSurfaceShortcutDisposition(id, surface, options)
  if (disposition === 'block') return false
  if (disposition === 'preempt' && surface) {
    closeNativeBrowserSurfaceForWindow(surface.windowId, 'shortcut-gated')
  }
  return true
}
