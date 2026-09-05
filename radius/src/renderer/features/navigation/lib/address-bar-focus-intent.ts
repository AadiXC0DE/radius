import { requestBrowserFocus } from './browser-focus-intent'
import { recordFocusDebug } from './focus-debug-log'

export interface AddressBarFocusIntent {
  requestId: number
  targetTabId: number
}

type AddressBarFocusIntentListener = () => void

let nextRequestId = 1
let pendingIntent: AddressBarFocusIntent | null = null
const listeners = new Set<AddressBarFocusIntentListener>()

/** Publish one durable focus intent. A matching AddressBar consumes it once. */
export function requestAddressBarFocus(targetTabId: number): AddressBarFocusIntent {
  const browserIntent = requestBrowserFocus(targetTabId, 'address-bar')
  const intent = { requestId: nextRequestId, targetTabId }
  nextRequestId += 1
  pendingIntent = intent
  recordFocusDebug('addressbar.intent.request', { intent, browserIntent })
  for (const listener of [...listeners]) listener()
  return intent
}

/** Acknowledge an intent only after its target AddressBar secured focus. */
export function consumeAddressBarFocusIntent(
  targetTabId: number | null,
  requestId?: number,
): AddressBarFocusIntent | null {
  if (
    targetTabId === null ||
    pendingIntent?.targetTabId !== targetTabId ||
    (requestId !== undefined && pendingIntent.requestId !== requestId)
  ) return null
  const intent = pendingIntent
  recordFocusDebug('addressbar.intent.consumed', { intent })
  pendingIntent = null
  return intent
}

export function subscribeAddressBarFocusIntent(listener: AddressBarFocusIntentListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function clearAddressBarFocusIntent(): void {
  if (pendingIntent) recordFocusDebug('addressbar.intent.cleared', { intent: pendingIntent })
  pendingIntent = null
}

export function peekAddressBarFocusIntent(): AddressBarFocusIntent | null {
  return pendingIntent
}

export function resetAddressBarFocusIntentForTests(): void {
  pendingIntent = null
  nextRequestId = 1
  listeners.clear()
}
