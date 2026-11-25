import assert from 'node:assert/strict'
import test from 'node:test'
import { buildGeneralSettingsRows } from '../../src/main/features/settings/general-settings-snapshot'
import { withNativeSettingsUpdateState } from '../../src/shared/updates/native-update-presentation'
import type { BrowserShellUpdateState } from '../../src/shared/updates/contracts'
import type { NativeSettingsSnapshot } from '../../src/shared/settings/types'
const preferences = { keepMacAwake: false, warnBeforeQuitting: true, updateAutomatically: true, spaceSwipeHaptics: true, fitPdfsInSplitView: true, animatePaneInsertion: true }
const state = { status: 'no-update', currentVersion: '1.2.3', channel: 'stable', requestedChannel: 'stable', updateChecksEnabled: true, buildMetadata: {} } as BrowserShellUpdateState
const runtime = { openAtLogin: true, loginSupported: true, downloads: { defaultDirectory: '/Downloads', promptForDownload: false } }
test('PDF split fitting is a live configurable checkbox', () => {
  for (const fitPdfsInSplitView of [true, false]) {
    const row = buildGeneralSettingsRows({ ...preferences, fitPdfsInSplitView }, state, runtime).find(row => row.id === 'fit-pdfs-in-split-view')
    assert.equal(row?.checkboxValue, fitPdfsInSplitView)
    assert.deepEqual(row?.actionPayload, { type: 'update-preference', key: 'fitPdfsInSplitView', value: !fitPdfsInSplitView })
  }
})
test('pane insertion animation is a live configurable checkbox', () => {
  for (const animatePaneInsertion of [true, false]) {
    const row = buildGeneralSettingsRows({ ...preferences, animatePaneInsertion }, state, runtime)
      .find(row => row.id === 'animate-pane-insertion')
    assert.equal(row?.checkboxValue, animatePaneInsertion)
    assert.deepEqual(row?.actionPayload, { type: 'update-preference', key: 'animatePaneInsertion', value: !animatePaneInsertion })
    assert.match(row?.description ?? '', /Reduce Motion/)
  }
})
test('General reflects runtime state and exposes real actions in three groups', () => {
  const rows = buildGeneralSettingsRows(preferences, state, runtime)
  assert.equal(rows.filter(row => row.kind === 'section-header').length, 2)
  assert.equal(rows.find(row => row.id === 'open-at-login')?.checkboxValue, true)
  assert.deepEqual(rows.find(row => row.id === 'nightly-builds')?.actionPayload, { type: 'set-update-channel', channel: 'nightly' })
  assert.deepEqual(rows.find(row => row.id === 'ask-download-location')?.actionPayload, { type: 'set-ask-download-location', value: true })
  assert.equal(rows.find(row => row.id === 'default-download-directory')?.description, '/Downloads')
  assert.equal(rows.find(row => row.id === 'finder-file-uploads')?.enabled, false)
  assert.equal(rows.find(row => row.id === 'finder-file-uploads')?.actionPayload, undefined)
})
test('policy-managed download preferences and unpackaged login remain read-only', () => {
  const rows = buildGeneralSettingsRows(preferences, state, { ...runtime, loginSupported: false,
    downloads: { ...runtime.downloads, defaultDirectoryPref: { userModifiable: false }, promptForDownloadPref: { userModifiable: false } } })
  assert.equal(rows.find(row => row.id === 'open-at-login')?.enabled, false)
  assert.equal(rows.find(row => row.id === 'ask-download-location')?.enabled, false)
  assert.equal(rows.find(row => row.id === 'default-download-directory')?.buttonEnabled, false)
})
test('live update events refresh General without probing any other settings', () => {
  const general = { rows: buildGeneralSettingsRows(preferences, state, runtime) }
  const snapshot = { panes: { general } } as unknown as NativeSettingsSnapshot
  const next = withNativeSettingsUpdateState(snapshot, { ...state, requestedChannel: 'nightly', channel: 'nightly', status: 'ready-to-install', canInstall: true })
  assert.equal(next.panes.general.rows?.find(row => row.id === 'nightly-builds')?.checkboxValue, true)
  assert.deepEqual(next.panes.general.rows?.find(row => row.id === 'general-update')?.actionPayload, { type: 'install-update' })
  assert.equal(next.panes.general.rows?.find(row => row.id === 'keep-mac-awake'), general.rows.find(row => row.id === 'keep-mac-awake'))
})

test('space swipe haptics toggle reflects both values and sends the inverse action', () => {
  for (const enabled of [true, false]) {
    const row = buildGeneralSettingsRows({ ...preferences, spaceSwipeHaptics: enabled }, state, runtime)
      .find(row => row.id === 'space-swipe-haptics')
    assert.equal(row?.checkboxValue, enabled)
    assert.deepEqual(row?.actionPayload, { type: 'update-preference', key: 'spaceSwipeHaptics', value: !enabled })
  }
})
