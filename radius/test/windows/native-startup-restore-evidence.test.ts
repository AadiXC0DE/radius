import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectNativeStartupRestore } from '../../src/main/windows/native-startup-restore-evidence.ts'
import type { BrowserShellTabSessionSnapshot } from '../../src/shared/tabs/tab-session.ts'

const saved: BrowserShellTabSessionSnapshot = { version: 3, tabs: [
  { id: 'private-id', url: 'https://private.example/path?token=private-token', title: 'Private title', metadata: { projectPath: '/private/project' }, pinned: true },
  { id: 'chat', url: 'radius://chat/?id=private-conversation', frozen: true },
], groups: [], activeTabId: 'private-id' }

test('distinguishes native emptiness, partial restore and unavailable inspection', () => {
  const options = { profilePersistentTabs: true, maxTabs: 2 }
  assert.equal(inspectNativeStartupRestore({ getBrowserTabs: () => [] }, saved, options).outcome, 'empty-native-model')
  assert.equal(inspectNativeStartupRestore({ getBrowserTabs: () => [{}] }, saved, options).outcome, 'count-mismatch')
  const unavailable = inspectNativeStartupRestore({}, saved, options)
  assert.equal(unavailable.tabInspection, 'unavailable')
  assert.equal(unavailable.nativeTabs, null)
  const failed = inspectNativeStartupRestore({ getBrowserTabs: () => { throw new Error('private error') } }, saved, options)
  assert.equal(failed.tabInspection, 'failed')
  assert.equal(failed.nativeTabs, null)
  assert.equal(inspectNativeStartupRestore({ getBrowserTabs: () => [{}, {}] }, saved, options).outcome, 'matched')
})

test('projects only bounded structural counters, excluding URLs, names, IDs and native error strings', () => {
  const evidence = inspectNativeStartupRestore({ getBrowserTabs: () => [], getBrowserTabSessionRestoreDiagnostics: () => ({
    requestedTabCount: 2, restoredTabCount: 0, skippedTabCount: 2,
    skippedGroupCount: -1, skippedOpenerCount: Infinity, error: 'private-token', path: '/private/project',
  }) }, saved, { profilePersistentTabs: true, maxTabs: 2 })
  assert.deepEqual(evidence.nativeCounters, { requestedTabCount: 2, restoredTabCount: 0, skippedTabCount: 2, skippedGroupCount: null, skippedOpenerCount: null })
  assert.equal(evidence.expectedInternalTabs, 1)
  assert.equal(evidence.expectedPinnedTabs, 1)
  assert.equal(evidence.expectedFrozenTabs, 1)
  assert.doesNotMatch(JSON.stringify(evidence), /private|Private|https:|radius:|metadata/)
})
