import type { CanonicalRadiusAgentEvent } from './canonical-radius-events'

export interface RadiusAgentEventObserverContext {
  readonly source: 'renderer' | 'main'
}

export type RadiusAgentEventObserver = (
  event: Readonly<CanonicalRadiusAgentEvent>,
  context: RadiusAgentEventObserverContext,
) => void

export class RadiusAgentEventObserverRegistry {
  private readonly observers = new Set<RadiusAgentEventObserver>()

  register(observer: RadiusAgentEventObserver): () => void {
    this.observers.add(observer)
    return () => {
      this.observers.delete(observer)
    }
  }

  notify(event: CanonicalRadiusAgentEvent, context: RadiusAgentEventObserverContext): void {
    for (const observer of this.observers) {
      try {
        observer(Object.freeze({ ...event, payload: Object.freeze({ ...event.payload }) }), context)
      } catch {
        // Observer failures must not affect chat execution or rendering.
      }
    }
  }
}

export const radiusAgentEventObserverRegistry = new RadiusAgentEventObserverRegistry()
