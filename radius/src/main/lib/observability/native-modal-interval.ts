/**
 * Marks time the main thread spends inside a synchronous native modal loop
 * that was started from JS: `[NSApp runModalForWindow:]` behind a native
 * bridge call, or a parentless `dialog.showMessageBox`, whose `[alert
 * runModal]` runs before the promise is returned. Node's loop is not pumped
 * while the user decides, so runtime health would otherwise report the dwell
 * time as a main-thread block.
 *
 * Only for calls that wait on the user. Synchronous work (file copies,
 * subprocesses, profile creation) is a real block and must stay unmarked.
 */
export type NativeModalIntervalListener = { entered: () => void; exited: () => void }

const listeners = new Set<NativeModalIntervalListener>()
let depth = 0

function notify(edge: keyof NativeModalIntervalListener): void {
  for (const listener of listeners) {
    try { listener[edge]() } catch { /* Diagnostics never affect the modal's caller. */ }
  }
}

/** Covers the synchronous extent of `run` only; nested calls form one interval. */
export function duringNativeModal<T>(run: () => T): T {
  if (depth++ === 0) notify('entered')
  try {
    return run()
  } finally {
    if (--depth === 0) notify('exited')
  }
}

export function onNativeModalInterval(listener: NativeModalIntervalListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
