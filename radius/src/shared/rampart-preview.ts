export const RAMPART_PREVIEW_POLICY_GET = 'rampart-preview:policy:get'
export const RAMPART_PREVIEW_POLICY_CHANGED = 'rampart-preview:policy:changed'
export const RAMPART_PREVIEW_POLICY_APPLIED = 'rampart-preview:policy:applied'
export type RampartPreviewPolicy = { enabled: boolean; generation: number }
export type RampartPreviewBridge = {
  getState(): RampartPreviewPolicy
  onChanged(listener: (policy: RampartPreviewPolicy) => void): () => void
}
