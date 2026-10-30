import type { WebContents } from 'electron'

import type { RampartPreviewPolicy } from '../../../shared/rampart-preview'
export type { RampartPreviewPolicy } from '../../../shared/rampart-preview'
type Dependencies = {
  installPolicy(enabled: boolean): number[]
  contents(id: number): WebContents | undefined
  enable(contents: WebContents): Promise<void>
  disable(contents: WebContents): Promise<void>
  publish(policy: RampartPreviewPolicy): Promise<void>
  onError(error: unknown): void
}

/** One browser-owned policy; per-tab services only consume its model work. */
export class GlobalRampartPreview {
  private policy: RampartPreviewPolicy = { enabled: false, generation: 0 }
  private installedPolicy = this.policy
  private transition = Promise.resolve()
  private attached = new Set<number>()
  constructor(private dependencies: Dependencies) {}
  state(): RampartPreviewPolicy { return { ...this.policy } }

  toggle(): Promise<void> {
    this.policy = { enabled: !this.policy.enabled, generation: this.policy.generation + 1 }
    const next = this.state()
    this.transition = this.transition.catch(() => {}).then(async () => {
      // Clear renderer-owned screenshots before allowing this policy to become
      // active. installPolicy then closes every native viewport synchronously.
      await this.dependencies.publish(next)
      if (next.generation !== this.policy.generation) return
      const ids = this.dependencies.installPolicy(next.enabled)
      this.installedPolicy = next
      for (const id of new Set([...ids, ...this.attached])) {
        const contents = this.dependencies.contents(id)
        if (contents && !contents.isDestroyed()) this.apply(contents, next)
      }
    })
    return this.transition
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
