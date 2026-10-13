import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const contentviewRuntimeSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts', import.meta.url),
  'utf8',
)
const browserCellContentSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-cell-content.tsx', import.meta.url),
  'utf8',
)

test('active page navigation and tab switches schedule native guest focus', () => {
  assert.match(contentviewRuntimeSource, /scheduleActiveContentViewFocus\(\{\s*focusMode: options\?\.focus,\s*reason: 'active-tab-navigation'/s)
  assert.match(contentviewRuntimeSource, /scheduleActiveContentViewFocus\(\{\s*focusMode: options\.focus,\s*reason: 'tab-switch'/s)
  assert.match(contentviewRuntimeSource, /reason: 'observed-active-tab-navigation'/)
  assert.match(contentviewRuntimeSource, /activeContentViewRegistry\.getActive\(\)/)
  assert.match(contentviewRuntimeSource, /resolveActiveGuestFocusMode\(request\.focusMode, request\.targetUrl\)/)
  assert.doesNotMatch(contentviewRuntimeSource, /await activeContentView\.whenReady\?\.\(\)/)
  assert.match(contentviewRuntimeSource, /Registry binding plus the native WebContents-id match is the\s*\/\/ readiness boundary/)
  assert.match(contentviewRuntimeSource, /activeContentViewRegistry\.subscribeActiveChange/)
  assert.match(contentviewRuntimeSource, /currentContentView !== activeContentView/)
  assert.match(contentviewRuntimeSource, /focusNativeContentView\(activeContentView\)/)
  assert.match(contentviewRuntimeSource, /fanOutInternalPageMessage\([\s\S]*?'newtab:focus-input'/)
  assert.match(contentviewRuntimeSource, /subscribeBrowserFocusIntent\(\(intent, previous\)[\s\S]*publishBrowserFocusIntent\(handle, intent\)/)
  assert.match(contentviewRuntimeSource, /targetLeaf\?\.tabId !== request\.targetTabId/)
  assert.match(contentviewRuntimeSource, /request\.targetCellId === undefined\s*\? activeGuestFocusCellId\(tabSlotsRef\.current, request\.targetTabId \?\? activeTabIdNow\)/)
  assert.match(contentviewRuntimeSource, /reason: 'active-tab-close'/)
  assert.match(contentviewRuntimeSource, /subscribePageFocusRestore/)
  assert.match(contentviewRuntimeSource, /if \(observedUrlChanged \|\| loadFinished\)/)
  assert.doesNotMatch(contentviewRuntimeSource, /ACTIVE_GUEST_FOCUS_RETRY_DELAYS_MS/)
  assert.doesNotMatch(contentviewRuntimeSource, /activeGuestFocusTimerIdsRef/)

  assert.match(
    browserCellContentSource,
    /onBoundReady=\{\(element\) => \{[\s\S]*boundContentViewReadyRef\.current = true[\s\S]*bind\(element\)/,
  )
  assert.match(
    browserCellContentSource,
    /onBound=\{\(element\) => \{[\s\S]*boundContentViewReadyRef\.current = true[\s\S]*bind\(element\)/,
  )
  assert.doesNotMatch(browserCellContentSource, /onBound=\{\(element\) => \{[\s\S]*bind\(null\)/)
  assert.doesNotMatch(browserCellContentSource, /webContents\.addEventListener\('focus'/)
})
