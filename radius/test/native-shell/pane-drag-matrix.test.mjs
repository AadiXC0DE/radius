import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { profiles, scenarios, matrix, invariants, selectCases, resultTemplate, summarizeResults } from './pane-drag-matrix.mjs'

test('catalog has stable unique IDs and all six profiles for every scenario', () => {
  assert.equal(scenarios.length, 86)
  assert.equal(matrix.length, 516)
  assert.equal(new Set(matrix.map(c => c.caseId)).size, matrix.length)
  for (const scenario of scenarios) {
    assert.match(scenario.id, /^[SCOWXGVQ]\d{2}$/)
    for (const key of ['fixture', 'steps', 'expected']) assert.ok(scenario[key].trim(), scenario.id + ': ' + key)
    assert.ok(['gap', 'partial'].includes(scenario.legacyCoverage))
    assert.deepEqual(matrix.filter(c => c.id === scenario.id).map(c => c.profile), profiles.map(p => p.id))
  }
})

test('standalone and chained transitions cannot disappear behind general split tests', () => {
  for (const id of ['S01', 'S03', 'S04', 'S05', 'S06', 'S08', 'C08', 'O04', 'O08', 'Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06']) {
    const scenario = scenarios.find(s => s.id === id)
    assert.equal(scenario.priority, 'P0', id)
    assert.equal(scenario.legacyCoverage, 'gap', id)
  }
  assert.equal(scenarios.filter(s => s.family === 'Q').length, 8)
})

test('selection is strict and release-blocking inventory is explicit', () => {
  assert.equal(selectCases({ priority: 'P0', profile: 'standard' }).length, 57)
  assert.equal(selectCases({ priority: 'P0' }).length, 342)
  assert.throws(() => selectCases({ profile: 'retinaa' }), /Unknown profile/)
  assert.throws(() => selectCases({ priority: 'P2' }), /Unknown priority/)
})

test('blank results never inherit a pass from previous smoke tests', () => {
  const summary = summarizeResults(resultTemplate())
  assert.deepEqual(summary.counts, { passed: 0, failed: 0, blocked: 0, 'not-run': 516 })
  assert.equal(summary.complete, false)
})

test('omitted rows remain not-run, not skipped or passed', () => {
  const summary = summarizeResults({ schemaVersion: 1, cases: [] })
  assert.equal(summary.counts['not-run'], 516)
  assert.equal(summary.outstanding.length, 516)
})

function passedReport() {
  const report = resultTemplate([matrix[0]])
  report.build = { radius: 'radius-commit+fingerprint', electron: 'electron-commit+fingerprint', nativeAddon: 'sha256' }
  Object.assign(report.cases[0], { status: 'passed', evidence: ['capture/manifest.json'], checkpoints: ['native-before-after.json'],
    checks: Object.fromEntries(Object.keys(invariants).map(key => [key, true])) })
  return report
}

test('pass requires build, evidence, checkpoints and every invariant declaration', () => {
  for (const mutate of [r => { r.build.radius = '' }, r => { r.cases[0].evidence = [] },
    r => { r.cases[0].checkpoints = [] }, r => { r.cases[0].checks.order = false }]) {
    const report = passedReport(); mutate(report)
    assert.throws(() => summarizeResults(report), /requires|require/)
  }
  assert.equal(summarizeResults(passedReport(), [matrix[0]]).complete, true)
  assert.equal(summarizeResults(passedReport()).counts['not-run'], 515)
})

test('unknown, duplicate and invalid-status receipts cannot inflate coverage', () => {
  const report = passedReport()
  report.cases.push(report.cases[0])
  assert.throws(() => summarizeResults(report), /Duplicate/)
  report.cases.pop(); report.cases[0].id = 'S99/standard'
  assert.throws(() => summarizeResults(report), /Unknown case/)
  report.cases[0].id = matrix[0].caseId; report.cases[0].status = 'skipped'
  assert.throws(() => summarizeResults(report), /Invalid status/)
})

test('failures and blockers require an actionable note and never complete a run', () => {
  for (const status of ['failed', 'blocked']) {
    const report = resultTemplate([matrix[0]])
    report.cases[0].status = status
    assert.throws(() => summarizeResults(report), /reason/)
    report.cases[0].notes = 'Standalone title drag has no usable input handle.'
    assert.equal(summarizeResults(report, [matrix[0]]).complete, false)
    assert.equal(summarizeResults(report, [matrix[0]]).counts[status], 1)
  }
})

test('CLI returns only requested inventory and rejects ambiguous modes', () => {
  const script = new URL('../../scripts/pane-drag-matrix.mjs', import.meta.url)
  const result = JSON.parse(execFileSync(process.execPath, [script.pathname, '--priority', 'P0', '--profile', 'standard', '--json'], { encoding: 'utf8' }))
  assert.equal(result.length, 57)
  const invalid = spawnSync(process.execPath, [script.pathname, '--template', '--json'], { encoding: 'utf8' })
  assert.equal(invalid.status, 2)
})

test('human-readable catalog matches every machine-readable scenario', () => {
  const doc = readFileSync(new URL('../../../docs/architecture/pane-drag-test-matrix.md', import.meta.url), 'utf8')
  for (const s of scenarios) {
    const escape = value => value.replaceAll('|', '\\|')
    const row = `| ${s.id} | ${s.priority} | ${escape(s.fixture)} | ${escape(s.steps)} | ${escape(s.expected)} | ${s.legacyCoverage} |`
    assert.ok(doc.includes(row), 'Missing or stale documentation for ' + s.id)
  }
})
