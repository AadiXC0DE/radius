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
