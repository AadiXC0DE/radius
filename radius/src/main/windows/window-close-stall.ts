/** How long a close the window accepted may stay undecided while nothing on
 * screen is waiting for the user. Electron reports a close that completes or
 * is refused; this bounds the case where it reports neither. It is a failure
 * limit, not a timing: an ordinary close settles in well under a second. */
export const WINDOW_CLOSE_STALL_MS = 10_000

/** Where a page's "leave this page?" question was put. `window`: over the whole
 * window, revealed for a close, so the user can answer it. `tab`: on its own
 * tab, which shows only while that tab is the visible one. */
export type UnloadPromptPlacement = 'window' | 'tab'
type Prompts = Record<UnloadPromptPlacement, number> & {
  /** When the last question over the window was answered, if one ever was. */
  answeredAt: number | null
}
const prompts = new Map<number, Prompts>()
const transactions = new Map<number, symbol>()

/** A yes voter remains alive while other windows vote. Its individual close
 * timer must defer to the shared transaction's prompt-aware deadline. */
export function trackWindowCloseTransaction(windowIds: readonly number[]): () => void {
  const attempt = Symbol('window-close-transaction')
  for (const id of windowIds) transactions.set(id, attempt)
  return () => {
    for (const id of windowIds) {
      if (transactions.get(id) === attempt) transactions.delete(id)
    }
  }
}

export function windowHasCloseTransaction(windowId: number): boolean {
  return transactions.has(windowId)
}

/** A page of this window is asking whether it may unload. Call the returned
 * function once the question is settled. */
export function noteWindowUnloadPrompt(windowId: number, placement: UnloadPromptPlacement): () => void {
  const entry = prompts.get(windowId) ?? { window: 0, tab: 0, answeredAt: null }
  entry[placement]++
  prompts.set(windowId, entry)
  let released = false
  return () => {
    if (released) return
    released = true
    entry[placement]--
    // The close continues from this answer, so its limit is counted from here.
    if (placement === 'window') entry.answeredAt = Date.now()
    // Nothing left to remember about a window that was only ever asked on a tab.
    else if (!entry.window && !entry.tab && entry.answeredAt === null && prompts.get(windowId) === entry) {
      prompts.delete(windowId)
    }
  }
}

export function windowUnloadPrompts(windowId: number): Readonly<Prompts> {
  return prompts.get(windowId) ?? { window: 0, tab: 0, answeredAt: null }
}

/** The window is gone; so is everything asked of it. */
export function forgetWindowUnloadPrompts(windowId: number): void {
  prompts.delete(windowId)
}
