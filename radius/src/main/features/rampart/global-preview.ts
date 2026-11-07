import type { WebContents } from 'electron'

import type { RampartPreviewPolicy } from '../../../shared/rampart-preview'
export type { RampartPreviewPolicy } from '../../../shared/rampart-preview'
type Dependencies = {
  installPolicy(enabled: boolean): number[]
  contents(id: number): WebContents | undefined
  enable(contents: WebContents): Promise<void>
  disable(contents: WebContents): Promise<void>
  publish(policy: RampartPreviewPolicy, waitForAcknowledgements: boolean): Promise<void>
  onError(error: unknown): void
}

/** One browser-owned policy; per-tab services only consume its model work. */
export class GlobalRampartPreview {
  private policy: RampartPreviewPolicy = { enabled: false, generation: 0 }
  private installedPolicy = this.policy
  private attached = new Set<number>()
  constructor(private dependencies: Dependencies) {}
  state(): RampartPreviewPolicy { return { ...this.policy } }

  toggle(): Promise<void> {
    this.policy = { enabled: !this.policy.enabled, generation: this.policy.generation + 1 }
    const next = this.state()
    if (!next.enabled) {
      // Disabling must not wait for a stalled shell or an older activation.
      // Remove the native policy before reporting the disabled state to shells.
      this.install(next)
      return this.dependencies.publish(next, false)
    }
    return this.enable(next)
  }

  private async enable(next: RampartPreviewPolicy): Promise<void> {
    try {
      // Only activation needs acknowledgement that old screenshots are gone.
      await this.dependencies.publish(next, true)
    } catch (error) {
      if (next.generation !== this.policy.generation) return
      // Failed activation must leave both the next shortcut and newly opened
      // shells following the installed policy. Use a new generation so a late
      // acknowledgement cannot restore the abandoned activation.
      this.policy = { enabled: this.installedPolicy.enabled, generation: next.generation + 1 }
      this.installedPolicy = this.state()
      await this.dependencies.publish(this.state(), false)
      throw error
    }
    if (next.generation === this.policy.generation) this.install(next)
  }

  private install(policy: RampartPreviewPolicy): void {
    const ids = this.dependencies.installPolicy(policy.enabled)
    this.installedPolicy = policy
    for (const id of new Set([...ids, ...this.attached])) {
      const contents = this.dependencies.contents(id)
      if (contents && !contents.isDestroyed()) this.apply(contents, policy)
    }
  }

  attach(contents: WebContents): void {
    if (this.attached.has(contents.id)) return
    this.attached.add(contents.id)
    contents.once('destroyed', () => this.attached.delete(contents.id))
    // Native defaults have already protected the first document. No polling or
    // forced wake-up of discarded tabs is required to start their consumer.
    this.apply(contents, this.installedPolicy)
  }

  private apply(contents: WebContents, policy: RampartPreviewPolicy): void {
    const task = policy.enabled ? this.dependencies.enable(contents) : this.dependencies.disable(contents)
    void task.catch(error => {
      if (policy.generation === this.installedPolicy.generation) this.dependencies.onError(error)
    })
  }
}
