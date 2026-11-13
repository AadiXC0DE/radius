/** Owns only the blocker started by this preference, never another task's lease. */
export class KeepAwakePreference {
  private blocker: number | undefined
  constructor(private readonly host: { start(): number; stop(id: number): void; onBattery(): boolean }) {}
  apply(enabled: boolean): void {
    if (enabled && !this.host.onBattery()) {
      if (this.blocker === undefined) this.blocker = this.host.start()
    } else if (this.blocker !== undefined) {
      this.host.stop(this.blocker)
      this.blocker = undefined
    }
  }
}
export const AUTOMATIC_UPDATE_IDLE_SECONDS = 5 * 60
export function mayInstallAutomatically(input: { enabled: boolean; idleSeconds: number; busy: boolean; canInstall: boolean }): boolean {
  return input.enabled && input.canInstall && !input.busy && input.idleSeconds >= AUTOMATIC_UPDATE_IDLE_SECONDS
}
