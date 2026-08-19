export type NativeOmnibarOwner<T> = Readonly<{
  promptId: string
  tabId: number | null
  webContents: T | null
  webContentsId: number | null
}>

/**
 * Owns the one native omnibar prompt for a browser window.
 *
 * A prompt token is immutable. Replacing the owner makes responses and
 * cleanup from the previous prompt stale, so they cannot act on or release
 * the replacement prompt.
 */
export class NativeOmnibarOwnership<T> {
  private owner: NativeOmnibarOwner<T> | null = null

  claim(owner: NativeOmnibarOwner<T>): void {
    this.owner = owner
  }

  current(): NativeOmnibarOwner<T> | null {
    return this.owner
  }

  isCurrentPrompt(promptId: string): boolean {
    return this.owner?.promptId === promptId
  }

  matchesTarget(tabId: number | null, webContentsId: number | null): boolean {
    return this.owner?.tabId === tabId && this.owner.webContentsId === webContentsId
  }

  release(promptId: string): NativeOmnibarOwner<T> | null {
    if (!this.isCurrentPrompt(promptId)) return null
    const released = this.owner
    this.owner = null
    return released
  }

  clear(): NativeOmnibarOwner<T> | null {
    const cleared = this.owner
    this.owner = null
    return cleared
  }
}
