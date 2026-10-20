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

test('native request counts account for profile-tab merges and deduplication without masking missing tabs', () => {
  for (const requested of [1, 3]) {
    const inspect = (actual: number) => inspectNativeStartupRestore({
      getBrowserTabs: () => Array.from({ length: actual }, () => ({})),
      getBrowserTabSessionRestoreDiagnostics: () => ({ requestedTabCount: requested, restoredTabCount: actual, skippedTabCount: 0 }),
    }, saved, { profilePersistentTabs: true })
    const healthy = inspect(requested)
    assert.equal(healthy.outcome, 'matched')
    assert.equal(healthy.expectedTabs, 2, 'keep the saved snapshot count as separate evidence')
    assert.equal(healthy.expectedNativeTabs, requested)
    assert.equal(healthy.comparisonSource, 'native-request')
    assert.equal(inspect(requested - 1).outcome, requested === 1 ? 'empty-native-model' : 'count-mismatch')
  }
})
