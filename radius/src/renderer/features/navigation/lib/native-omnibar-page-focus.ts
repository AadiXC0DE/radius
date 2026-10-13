export interface NativeOmnibarPageFocusChange {
  promptId: string
  active: boolean
}

/** Keeps stale omnibar cleanup from re-enabling page autofocus for a newer prompt. */
export class NativeOmnibarPageFocusLease {
  private promptId: string | null = null

  update(change: NativeOmnibarPageFocusChange): boolean {
    const promptId = change.promptId.trim()
    if (!promptId) return this.isActive()

    if (change.active) {
      this.promptId = promptId
    } else if (this.promptId === promptId) {
      this.promptId = null
    }
    return this.isActive()
  }

  isActive(): boolean {
    return this.promptId !== null
  }
}
