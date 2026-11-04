import { ipcRenderer } from 'electron'
import { RAMPART_PREVIEW_POLICY_GET, RAMPART_PREVIEW_POLICY_CHANGED, RAMPART_PREVIEW_POLICY_APPLIED, type RampartPreviewPolicy } from '@shared/rampart-preview'

export function createRampartPreviewBridge() {
  const listeners = new Set<(state: RampartPreviewPolicy) => void>()
  let state = ipcRenderer.sendSync(RAMPART_PREVIEW_POLICY_GET) as RampartPreviewPolicy
  ipcRenderer.on(RAMPART_PREVIEW_POLICY_CHANGED, (_event, next: RampartPreviewPolicy) => {
    if (next.generation >= state.generation) {
      state = next
      for (const listener of listeners) listener({ ...state })
    }
    ipcRenderer.send(RAMPART_PREVIEW_POLICY_APPLIED, next.generation)
  })
  return {
    getState: () => ({ ...state }),
    onChanged(listener: (state: RampartPreviewPolicy) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
