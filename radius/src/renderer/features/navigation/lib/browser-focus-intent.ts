import type { BrowserFocusIntent, BrowserFocusTarget } from '@shared/tabs/browser-focus-intent'
import { recordFocusDebug } from './focus-debug-log'
import {
  fanOutInternalPageMessage,
  type InternalPageMessageTarget,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'

type FocusIntentListener = (intent: BrowserFocusIntent, previous: BrowserFocusIntent | null) => void

let nextRequestId = 1
let currentIntent: BrowserFocusIntent | null = null
const listeners = new Set<FocusIntentListener>()

export function requestBrowserFocus(
  targetTabId: number | null,
  target: BrowserFocusTarget,
): BrowserFocusIntent {
  const previous = currentIntent
  const intent = { requestId: nextRequestId++, targetTabId, target }
  currentIntent = intent
  recordFocusDebug('intent.request', { intent, previous })
  for (const listener of [...listeners]) listener(intent, previous)
  return intent
}

export function getBrowserFocusIntent(): BrowserFocusIntent | null {
  return currentIntent
}

export function recordBrowserGuestFocus(targetTabId: number): void {
  recordFocusDebug('intent.native-guest-observed', {
    targetTabId, current: currentIntent, accepted: !currentIntent || currentIntent.target === 'browser-chrome',
  })
  if (currentIntent && currentIntent.target !== 'browser-chrome') return
  requestBrowserFocus(targetTabId, 'page')
}

export function isCurrentBrowserFocusIntent(intent: BrowserFocusIntent): boolean {
  return currentIntent?.requestId === intent.requestId
}

export function subscribeBrowserFocusIntent(listener: FocusIntentListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function publishBrowserFocusIntent(
  page: InternalPageMessageTarget & { id: number },
  intent: BrowserFocusIntent,
): void {
  recordFocusDebug('intent.publish', {
    intent, recipientTabId: page.id, deliveredTarget: page.id === intent.targetTabId ? intent.target : 'page',
  })
  fanOutInternalPageMessage(page, 'newtab:focus-intent', {
    ...intent,
    target: page.id === intent.targetTabId ? intent.target : 'page',
  })
}
