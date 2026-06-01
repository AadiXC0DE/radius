import type { CanonicalSolAgentEvent } from './canonical-sol-events'

export interface SolAgentEventObserverContext {
  readonly source: 'renderer' | 'main'
}

export type SolAgentEventObserver = (
  event: Readonly<CanonicalSolAgentEvent>,
  context: SolAgentEventObserverContext,
) => void

export class SolAgentEventObserverRegistry {
  private readonly observers = new Set<SolAgentEventObserver>()

  register(observer: SolAgentEventObserver): () => void {
    this.observers.add(observer)
    return () => {
      this.observers.delete(observer)
    }
  }

  notify(event: CanonicalSolAgentEvent, context: SolAgentEventObserverContext): void {
    for (const observer of this.observers) {
      try {
        observer(Object.freeze({ ...event, payload: Object.freeze({ ...event.payload }) }), context)
      } catch {
        // Observer failures must not affect chat execution or rendering.
      }
    }
  }
}

export const solAgentEventObserverRegistry = new SolAgentEventObserverRegistry()
