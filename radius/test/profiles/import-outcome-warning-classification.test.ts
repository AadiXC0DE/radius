import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverBrowserProfiles } from '../../../packages/profile-extractor/src/profile-extractor'
import { browserImportOutcomeFromRun, nuxImportResultMessage } from '../../src/main/features/nux/nux-import-outcome'
import { diaOutcomeFixture, DIA_COMPATIBILITY_NOTE } from './fixtures/dia-import-outcomes'

test('the ignored compatibility note is produced by real Dia discovery against a synthetic profile', () => {
  const home = mkdtempSync(join(tmpdir(), 'dia-outcome-discovery-'))
  try {
    const root = join(home, 'Library/Application Support/Dia/User Data')
    mkdirSync(join(root, 'Default'), { recursive: true })
    writeFileSync(join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Synthetic' } } } }))
    writeFileSync(join(root, 'Default/Preferences'), '{}')
    const discovery = discoverBrowserProfiles({ homeDir: home, browsers: ['dia'], skipSurfaceProbes: true })
    assert.equal(discovery.profiles.length, 1)
    const warning = discovery.profiles[0].warnings.find(warning => warning.code === 'dia_compatibility')
    assert.ok(warning)
    assert.equal(`${warning.code}: ${warning.message}`, DIA_COMPATIBILITY_NOTE)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('successful Dia import is not partial merely because discovery supplies compatibility notes', () => {
  const run = diaOutcomeFixture()
  const original = structuredClone(run)
  const result = browserImportOutcomeFromRun(run, 5)
  assert.equal(result.status, 'completed')
  assert.equal(result.warningCount, 0)
  assert.deepEqual(run, original, 'retain original diagnostics in import receipts')
})

test('Settings success is compact and does not imply unknown totals or zero failures are errors', () => {
  const message = nuxImportResultMessage(browserImportOutcomeFromRun(diaOutcomeFixture(), 5), 'settings')
  assert.equal(message.message, 'Browser import completed')
  assert.match(message.detail, /5 profiles imported/)
  assert.doesNotMatch(message.detail, /unavailable|0 profiles could not|warnings|try another/i)
  assert.ok(message.detail.length < 250)
})

test('one real cookie warning survives compatibility-note classification with an actionable Settings result', () => {
  const outcome = browserImportOutcomeFromRun(diaOutcomeFixture('cookie-warning'), 5)
  assert.equal(outcome.status, 'partial')
  assert.equal(outcome.warningCount, 1)
  const message = nuxImportResultMessage(outcome, 'settings')
  assert.match(message.detail, /Cookies: 1 .*review/)
  assert.match(message.detail, /sign in again/i)
  assert.match(message.detail, /Destination rejected data:/)
  assert.doesNotMatch(message.detail, /0 profiles could not|total unavailable|6 import warnings/)
  assert.doesNotMatch(message.detail, /Synthetic|fixture-|\/synthetic/)
})

test('unsupported, unknown, invalid, and no-op diagnostics are never broadly discarded', () => {
  for (const warning of ['selected store unsupported', 'source missing', 'source empty', 'disabled by policy',
    'duplicate or unreadable entries', `${DIA_COMPATIBILITY_NOTE} Read failed.`, 'dia_compatibility: different diagnostic']) {
    const run = diaOutcomeFixture()
    run.profiles[0].summary.warnings.push(warning)
    run.warnings.push(warning)
    assert.equal(browserImportOutcomeFromRun(run, 5).status, 'partial', warning)
  }
  const empty = browserImportOutcomeFromRun(diaOutcomeFixture('empty'), 5)
  assert.equal(empty.status, 'completed', 'empty/missing counts alone are not failed data')
  assert.equal(browserImportOutcomeFromRun(diaOutcomeFixture('unknown-warning'), 5).status, 'partial')
})

test('profile failures, additional warnings and structured affected items cannot be hidden by informational text', () => {
  const failure = browserImportOutcomeFromRun(diaOutcomeFixture('failed-profile'), 5)
  assert.equal(failure.status, 'partial')
  assert.equal(failure.failedProfileCount, 1)
  assert.match(nuxImportResultMessage(failure, 'settings').detail, /1 profile could not be imported/)
  assert.equal(browserImportOutcomeFromRun(diaOutcomeFixture(), 5, 1).status, 'partial')
  const run = diaOutcomeFixture()
  run.profiles[0].summary.warningDetails = [{ surface: 'tabs', count: 3, reason: DIA_COMPATIBILITY_NOTE }]
  run.warningDetails = run.profiles[0].summary.warningDetails
  assert.equal(browserImportOutcomeFromRun(run, 5).status, 'partial', 'never filter structured affected items by text')
})

test('top-level-only and unknown-count failures remain visible without inventing affected totals', () => {
  const run = diaOutcomeFixture()
  run.warnings.push('A final store flush could not be confirmed.')
  let outcome = browserImportOutcomeFromRun(run, 5)
  assert.equal(outcome.status, 'partial')
  assert.equal(outcome.warningCount, 1)
  run.profiles[0].summary.warningDetails = [
    { surface: 'passwords', count: 2, reason: 'Rejected entries' },
    { surface: 'passwords', reason: 'Unsupported entries without a supplied count' },
  ]
  run.warningDetails = run.profiles[0].summary.warningDetails
  outcome = browserImportOutcomeFromRun(run, 5)
  const message = nuxImportResultMessage(outcome, 'settings')
  assert.match(message.detail, /Passwords: At least 2 reported items need review/)
  assert.doesNotMatch(message.detail, /Passwords: 2 reported items need review/)
})

test('no committed profiles cannot become success when every diagnostic is informational', () => {
  const run = diaOutcomeFixture()
  for (const profile of run.profiles) { profile.profile = null; profile.summary.success = false }
  const outcome = browserImportOutcomeFromRun(run, 5)
  assert.equal(outcome.status, 'failed')
  assert.equal(outcome.failedProfileCount, 5)
  assert.equal(nuxImportResultMessage(outcome, 'settings').message, 'Browser import failed')
})

test('Settings exposes bounded reason categories and actions for exact production diagnostics', () => {
  for (const [reason, label, action] of [
    ['Some passwords could not be read from the source browser.', 'Source access:', 'Check access to the source browser'],
    ['Some sign-ins were rejected by the browser.', 'Destination rejected data:', 'Compare affected data with the source'],
    ['Entries were duplicates, unreadable, or rejected by the destination.', 'Skipped records:', 'Compare imported data with the source'],
    ['destination autofill-card writer is unavailable', 'Unsupported destination:', 'Keep the original data'],
    ['The browser could not finish saving sign-ins. Try again.', 'Saving not confirmed:', 'Check the imported data before retrying'],
  ]) {
    const run = diaOutcomeFixture()
    run.profiles[0].summary.warnings.push(reason)
    run.profiles[0].summary.warningDetails = [{ surface: 'passwords', count: 1, reason }]
    run.warnings.push(reason)
    run.warningDetails = run.profiles[0].summary.warningDetails
    const original = structuredClone(run)
    const outcome = browserImportOutcomeFromRun(run, 5)
    const message = nuxImportResultMessage(outcome, 'settings')
    assert.equal(outcome.status, 'partial')
    assert.equal(outcome.warningCount, 1)
    assert.ok(message.detail.includes(label), reason)
    assert.ok(message.detail.includes(action), reason)
    assert.deepEqual(run, original)
  }
})

test('unknown diagnostics give a private-safe next step and never become a success', () => {
  const run = diaOutcomeFixture()
  const privateReason = '/Users/private/person/Default/Login Data token=secret fixture-private'
  run.profiles[0].summary.warnings.push(privateReason)
  run.profiles[0].summary.warningDetails = [{ surface: 'passwords', reason: privateReason }]
  run.warnings.push(privateReason)
  const outcome = browserImportOutcomeFromRun(run, 5)
  assert.equal(outcome.status, 'partial')
  const message = nuxImportResultMessage(outcome, 'settings')
  assert.match(message.detail, /Other warning:.*unclassified issue/)
  assert.match(message.detail, /contact Radius support before retrying/)
  assert.doesNotMatch(JSON.stringify({ outcome, message }), /private|token=secret|Login Data|fixture-private/)
})

test('76 unknown warnings remain 76 warnings with one bounded reason row, not 76 claimed false positives', () => {
  const run = diaOutcomeFixture()
  const warnings = Array.from({ length: 76 }, (_, i) => `Unclassified diagnostic ${i}`)
  run.profiles[0].summary.warnings.push(...warnings)
  run.warnings.push(...warnings)
  const outcome = browserImportOutcomeFromRun(run, 5)
  const message = nuxImportResultMessage(outcome, 'settings')
  assert.equal(outcome.status, 'partial')
  assert.equal(outcome.warningCount, 76)
  assert.equal(message.detail.match(/Other warning:/g)?.length, 1)
  assert.match(message.detail, /76 import warnings require review/)
  assert.ok(message.detail.length < 600)
})

test('count-only legacy outcomes and additional warnings get the unclassified fallback', () => {
  const outcome = browserImportOutcomeFromRun(diaOutcomeFixture(), 5, 1)
  assert.match(nuxImportResultMessage(outcome, 'settings').detail, /Other warning:/)
  const legacy = { status: 'partial' as const, importedProfileIds: ['one'], importedProfileCount: 1,
    failedProfileCount: 0, warningCount: 1, categories: [] }
  assert.match(nuxImportResultMessage(legacy, 'settings').detail, /Other warning:/)
})

test('near-match diagnostics and structured compatibility text are not assigned a reassuring known category', () => {
  for (const reason of [DIA_COMPATIBILITY_NOTE, 'Some sign-ins were rejected by the browser. /private/new-detail', 'toString']) {
    const run = diaOutcomeFixture()
    run.profiles[0].summary.warningDetails = [{ surface: 'cookies', count: 1, reason }]
    const outcome = browserImportOutcomeFromRun(run, 5)
    const message = nuxImportResultMessage(outcome, 'settings')
    assert.equal(outcome.status, 'partial')
    assert.match(message.detail, /Other warning:/)
    assert.doesNotMatch(message.detail, /Destination rejected data:|\/private/)
  }
})
