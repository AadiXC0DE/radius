import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const mainSource = readFileSync(
  new URL('../../src/main/index.ts', import.meta.url),
  'utf8',
)

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  assert.notEqual(startIndex, -1, `missing source marker: ${start}`)
  const endIndex = source.indexOf(end, startIndex + start.length)
  assert.notEqual(endIndex, -1, `missing source marker: ${end}`)
  return source.slice(startIndex, endIndex)
}

test('Cmd+T shortcut creation coalesces in main before native work', () => {
  const schedulerSource = sourceBetween(
    mainSource,
    'function scheduleNativeBlankBrowserTabShortcut',
    'function resolveDownloadScopeForWindow',
  )
  const existingBranchSource = sourceBetween(
    schedulerSource,
    'if (existing) {',
    'const leadingTimer = setTimeout',
  )

  assert.match(schedulerSource, /NEW_TAB_SHORTCUT_LEADING_CREATE_DELAY_MS/)
  assert.match(schedulerSource, /NEW_TAB_SHORTCUT_REPEAT_COALESCE_MS/)
  assert.match(schedulerSource, /createNativeBlankBrowserTabs\(window, 1\)/)
  assert.match(schedulerSource, /pendingNewTabShortcutBurstsByWindowId\.set\(window\.id, \{[\s\S]*count: 0,[\s\S]*leadingTimer,[\s\S]*repeatTimer,[\s\S]*\}\)/)
  assert.doesNotMatch(existingBranchSource, /clearTimeout\(existing\.timer\)/)
})

test('Cmd+T shortcut bursts use the native cheap result path', () => {
  const createBurstSource = sourceBetween(
    mainSource,
    'function createNativeBlankBrowserTabs',
    'function scheduleNativeBlankBrowserTabShortcut',
  )

  assert.match(createBurstSource, /createBrowserTabs\({/)
  assert.match(createBurstSource, /lazyBrowserTabs: true/)
  assert.match(createBurstSource, /emitCreatedEvents: false/)
  assert.match(createBurstSource, /resultMode: 'webContentsHandleIds'/)
  assert.match(createBurstSource, /createNativeBlankBrowserTabsForBurst/)
  assert.match(createBurstSource, /activeTabAlreadyCreated/)
  assert.match(createBurstSource, /const cause = newTabShortcutCause\('main\.shortcut\.tabs\.new-burst', requestedCount\)/)
  assert.match(createBurstSource, /createNativeBlankBrowserTabs\(window, requestedCount, \{[\s\S]*cause,[\s\S]*index: leadingActiveTab\.index/)
  assert.doesNotMatch(createBurstSource, /NATIVE_NEW_TAB_SHORTCUT_BACKGROUND_CHUNK_SIZE/)
  assert.doesNotMatch(createBurstSource, /finalizeDeferredCurrentWindowNotification/)
  assert.doesNotMatch(createBurstSource, /setImmediate\(resolve\)/)
  assert.doesNotMatch(createBurstSource, /moveBrowserTab\(leadingActiveTab\.id/)
})
