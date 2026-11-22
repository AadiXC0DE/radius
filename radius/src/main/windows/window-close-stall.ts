/** How long a close the window accepted may stay undecided while nothing on
 * screen is waiting for the user. Electron reports a close that completes or
 * is refused; this bounds the case where it reports neither. It is a failure
 * limit, not a timing: an ordinary close settles in well under a second. */
export const WINDOW_CLOSE_STALL_MS = 10_000

/** Where a page's "leave this page?" question was put. `window`: over the whole
 * window, revealed for a close, so the user can answer it. `tab`: on its own
 * tab, which shows only while that tab is the visible one. */
export type UnloadPromptPlacement = 'window' | 'tab'
type Prompts = Record<UnloadPromptPlacement, number>
const prompts = new Map<number, Prompts>()

/** A page of this window is asking whether it may unload. Call the returned
 * function once the question is settled. */
export function noteWindowUnloadPrompt(windowId: number, placement: UnloadPromptPlacement): () => void {
  const entry = prompts.get(windowId) ?? { window: 0, tab: 0 }
  entry[placement]++
  prompts.set(windowId, entry)
  let released = false
  return () => {
    if (released) return
    released = true
    entry[placement]--
    if (!entry.window && !entry.tab && prompts.get(windowId) === entry) prompts.delete(windowId)
  }
}

export function windowUnloadPrompts(windowId: number): Readonly<Prompts> {
  return prompts.get(windowId) ?? { window: 0, tab: 0 }
}
