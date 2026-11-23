// A coordinator may prevent one native close only to close its members first.
// This is an event-scoped asynchronous vote, never a window-wide veto exemption.
const deferrals = new WeakMap<object, Promise<boolean>>()

export function registerWindowCloseDeferral(event: object, completion: Promise<boolean>): void {
  if (!deferrals.has(event)) deferrals.set(event, completion)
}

export function windowCloseDeferral(event: object): Promise<boolean> | undefined {
  return deferrals.get(event)
}
