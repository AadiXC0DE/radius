import type { BrowserShortcutId } from '@shared/shortcuts/contracts'

export type BrowserShortcutHandler = () => void

export type RendererBrowserShortcutPriority =
  | 'declarative'
  | 'feature'
  | 'application'

type Registration = {
  handler: BrowserShortcutHandler
  owner: object
  priority: RendererBrowserShortcutPriority
  sequence: number
  token: symbol
}

export type RendererBrowserShortcutResolution = Pick<
  Registration,
  'handler' | 'priority'
>

const PRIORITY_RANK: Record<RendererBrowserShortcutPriority, number> = {
  declarative: 100,
  feature: 200,
  application: 300,
}

/**
 * Framework-independent handlers consumed by the renderer's one shortcut
 * transport. Native-shell application services register here so React can be
 * reduced to transport/fallback plumbing instead of owning product commands.
 */
export class RendererBrowserShortcutRegistry {
  private readonly registrations = new Map<
    BrowserShortcutId,
    Map<object, Registration>
  >()
  private nextSequence = 0
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  register(
    id: BrowserShortcutId,
    owner: object,
    handler: BrowserShortcutHandler,
    priority: RendererBrowserShortcutPriority = 'application',
  ): () => void {
    const wasAvailable = this.registrations.has(id)
    const token = Symbol(id)
    const registrations = this.registrations.get(id) ?? new Map<object, Registration>()
    registrations.set(owner, {
      handler,
      owner,
      priority,
      sequence: ++this.nextSequence,
      token,
    })
    this.registrations.set(id, registrations)
    if (!wasAvailable) this.notifyAvailabilityChanged()
    return () => {
      const current = this.registrations.get(id)
      if (current?.get(owner)?.token !== token) return
      current.delete(owner)
      if (current.size === 0) {
        this.registrations.delete(id)
        this.notifyAvailabilityChanged()
      }
    }
  }

  get(id: BrowserShortcutId): BrowserShortcutHandler | undefined {
    return this.resolve(id)?.handler
  }

  resolve(id: BrowserShortcutId): RendererBrowserShortcutResolution | undefined {
    const registrations = this.registrations.get(id)
    if (!registrations) return undefined

    let winner: Registration | undefined
    for (const registration of registrations.values()) {
      if (
        !winner
        || PRIORITY_RANK[registration.priority] > PRIORITY_RANK[winner.priority]
        || (
          registration.priority === winner.priority
          && registration.sequence > winner.sequence
        )
      ) {
        winner = registration
      }
    }
    return winner
  }

  private notifyAvailabilityChanged(): void {
    for (const listener of this.listeners) listener()
  }
}

export const rendererBrowserShortcutRegistry = new RendererBrowserShortcutRegistry()
