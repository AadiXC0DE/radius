/** Keep window teardown offscreen without bypassing native unload decisions. */
interface QuitPresentationWindow {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  hide(): void
  showInactive(): void
}

export class AppQuitPresentation<W extends QuitPresentationWindow> {
  private active = false
  private generation = 0
  private readonly hidden = new Set<W>()

  begin(windows: readonly W[]): void {
    if (this.active) return
    this.active = true
    this.generation++
    for (const window of windows) {
      if (window.isDestroyed() || !window.isVisible() || window.isMinimized()) continue
      this.hidden.add(window)
      window.hide()
    }
  }

  cancel(): void {
    this.active = false
    this.generation++
    const windows = [...this.hidden]
    this.hidden.clear()
    for (const window of windows) if (!window.isDestroyed()) window.showInactive()
  }

  presentPrompt(window: W): ((accepted: boolean) => void) | null {
    if (!this.active || window.isDestroyed()) return null
    const generation = this.generation
    this.hidden.add(window)
    window.showInactive()
    return accepted => {
      if (accepted && this.active && generation === this.generation && !window.isDestroyed()) window.hide()
    }
  }
}

export const appQuitPresentation = new AppQuitPresentation<QuitPresentationWindow>()
