export class RadiusAgentEventObserverRegistry {
    observers = new Set();
    register(observer) {
        this.observers.add(observer);
        return () => {
            this.observers.delete(observer);
        };
    }
    notify(event, context) {
        for (const observer of this.observers) {
            try {
                observer(Object.freeze({ ...event, payload: Object.freeze({ ...event.payload }) }), context);
            }
            catch {
                // Observer failures must not affect chat execution or rendering.
            }
        }
    }
}
export const radiusAgentEventObserverRegistry = new RadiusAgentEventObserverRegistry();
