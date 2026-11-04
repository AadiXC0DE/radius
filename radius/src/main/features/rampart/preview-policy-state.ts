import type { RampartPreviewPolicy } from '../../../shared/rampart-preview'
let policy: RampartPreviewPolicy = { enabled: false, generation: 0 }
const listeners = new Set<() => void>()
export const rampartPreviewPolicy = () => policy
export function updateRampartPreviewPolicy(next: RampartPreviewPolicy): void {
  if (next.generation < policy.generation) return
  policy = next
  for (const listener of listeners) listener()
}
export function onRampartPreviewPolicyChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
