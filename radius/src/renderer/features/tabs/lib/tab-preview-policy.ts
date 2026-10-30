import { flushSync } from 'react-dom'
import type { RampartPreviewBridge, RampartPreviewPolicy } from '@shared/rampart-preview'

const bridge = typeof window === 'undefined' ? undefined
  : (window as Window & { browserShell?: { rampartPreview?: RampartPreviewBridge } }).browserShell?.rampartPreview
let policy: RampartPreviewPolicy = bridge?.getState() ?? { enabled: false, generation: 0 }
const listeners = new Set<() => void>()
export const tabPreviewPolicy = () => policy
export const subscribeTabPreviewPolicy = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
bridge?.onChanged(next => {
  if (next.generation < policy.generation) return
  policy = next
  // Existing <img> placeholders must be removed before preload acknowledges
  // invalidation, including a cached source already held in component state.
  flushSync(() => { for (const listener of listeners) listener() })
})
export const canUseTabPreview = (generation = policy.generation) =>
  !policy.enabled && generation === policy.generation
