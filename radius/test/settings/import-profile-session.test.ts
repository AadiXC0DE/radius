import assert from 'node:assert/strict'
import test from 'node:test'
import { runSettingsBrowserImport } from '../../src/main/features/settings/import-data/browser-session'
import { nuxImportResultMessage, type BrowserImportOutcome } from '../../src/main/features/nux/nux-import-outcome'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'
const cancelled = { profiles: [], outcome: { status: 'cancelled' as const } }

function setup() {
  const calls: string[] = []
  let close!: () => void
  let isCurrent!: () => boolean
  const bridge = {
    showNuxInSettingsWindow: (data: { phase?: string }, callbacks?: { onClose?: (completed: boolean) => void }) => {
      calls.push(`show:${data.phase}`); close = () => callbacks?.onClose?.(false); return true
    },
    closeBrowserImportDialog: () => { calls.push('close-dialog'); return true },
    closeNuxWindow: () => { calls.push('close-host'); close(); return true },
    focusNuxWindow: () => { calls.push('focus'); return true },
  }
  const runWizard = async (options: { presentationMode?: string; isCurrent?: () => boolean }) => {
    calls.push(`wizard:${options.presentationMode}`)
    isCurrent = options.isCurrent!
    assert.equal(isCurrent(), true)
    return cancelled
  }
  return { bridge, runWizard, calls, reportOutcome: async () => { calls.push('report') }, close: () => close(), current: () => isCurrent() }
}

test('cancel/empty import restores Settings and invalidates late discovery', async () => {
  const h = setup()
  assert.deepEqual(await runSettingsBrowserImport(h), [])
  assert.deepEqual(h.calls, ['show:import', 'wizard:nux', 'close-dialog', 'close-host'])
  assert.equal(h.current(), false)
})

test('successful imports report completion and return profiles without setting defaults or opening/closing browser windows', async () => {
  const h = setup()
  const profiles: BrowserShellProfileRecord[] = [{ id: 'new-profile', name: 'Synthetic', avatar: '', partition: 'persist:fixture', createdAtMs: 1 }]
  const result = await runSettingsBrowserImport({ ...h, runWizard: async options => { await h.runWizard(options); return { profiles, outcome: { status: 'completed', importedProfileIds: ['new-profile'], importedProfileCount: 1, failedProfileCount: 0, warningCount: 0, categories: [] } } } })
  assert.equal(result, profiles)
  assert.deepEqual(h.calls, ['show:import', 'wizard:nux', 'report', 'close-dialog', 'close-host'])
})

test('permission/parser/executor failures release both modal and host, allowing retry', async () => {
  for (const reason of ['permission denied', 'invalid archive', 'executor failed']) {
    const h = setup()
    await assert.rejects(runSettingsBrowserImport({ ...h, runWizard: async () => { throw new Error(reason) } }), { message: reason })
    assert.deepEqual(h.calls, ['show:import', 'close-dialog', 'close-host'])
    await runSettingsBrowserImport(setup())
  }
})

test('closing the host invalidates pending work without closing another owner', async () => {
  const h = setup()
  await runSettingsBrowserImport({ ...h, runWizard: async options => {
    await h.runWizard(options); h.close(); assert.equal(options.isCurrent!(), false); return cancelled
  } })
  assert.deepEqual(h.calls, ['show:import', 'wizard:nux'])
})

test('a rejected host does not start discovery or close active onboarding', async () => {
  const h = setup()
  h.bridge.showNuxInSettingsWindow = () => false
  await assert.rejects(runSettingsBrowserImport(h), /Unable to open import/)
  assert.deepEqual(h.calls, [])
  await runSettingsBrowserImport(setup())
})

test('repeated clicks focus the current import rather than create a second wizard', async () => {
  const h = setup()
  let done!: () => void
  const waiting = new Promise<void>(resolve => { done = resolve })
  const first = runSettingsBrowserImport({ ...h, runWizard: async options => { await h.runWizard(options); await waiting; return cancelled } })
  await runSettingsBrowserImport(h)
  assert.deepEqual(h.calls, ['show:import', 'wizard:nux', 'focus'])
  done(); await first
})

test('cleanup failure still releases the host and re-entry lock', async () => {
  const h = setup()
  h.bridge.closeBrowserImportDialog = () => { throw new Error('dialog cleanup') }
  await assert.rejects(runSettingsBrowserImport(h), /dialog cleanup/)
  assert.equal(h.calls.at(-1), 'close-host')
  await runSettingsBrowserImport(setup())
})

test('resolved failed and partial imports keep their result details visible before closing', async () => {
  for (const status of ['failed', 'partial'] as const) {
    const h = setup()
    const outcome: BrowserImportOutcome = { status, reason: 'import-failed', importedProfileIds: [], importedProfileCount: 0, failedProfileCount: 2, warningCount: 3, categories: [{ profileId: null, surface: 'tabs', warningCount: 3 }] }
    let reported: BrowserImportOutcome | undefined
    await runSettingsBrowserImport({ ...h, runWizard: async () => ({ profiles: [], outcome }), reportOutcome: async value => {
      reported = value; assert.deepEqual(h.calls, ['show:import'])
    } })
    assert.equal(reported, outcome)
    const notice = nuxImportResultMessage(outcome, 'settings')
    assert.match(notice.detail, /2 profiles could not be imported/)
    assert.match(notice.detail, /3 import warnings/)
    assert.match(notice.detail, /Tabs/)
    assert.match(notice.detail, /try another import from Settings/)
    assert.doesNotMatch(notice.detail, /continue setup/)
    assert.deepEqual(h.calls, ['show:import', 'close-dialog', 'close-host'])
  }
})

test('closing Settings during discovery or immediate Reduced Motion dismissal cancels quietly', async () => {
  for (const error of ['This browser import is no longer active.', 'late reader failure']) {
    const h = setup()
    assert.deepEqual(await runSettingsBrowserImport({ ...h, runWizard: async () => {
      h.close(); throw new Error(error)
    } }), [])
    assert.deepEqual(h.calls, ['show:import'])
    await runSettingsBrowserImport(setup())
  }
})
