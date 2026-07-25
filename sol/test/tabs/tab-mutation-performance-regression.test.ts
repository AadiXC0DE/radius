import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  DEFAULT_COMMAND_COUNT,
  DEFAULT_TAB_COUNTS,
  buildTabMutationScenarioPlan,
  evaluateTabMutationRegression,
} from '../../scripts/lib/tab-mutation-performance-regression.mjs'

function passingCommand(nativeAckP95Ms: number, frameP95Ms: number) {
  return {
    commands: DEFAULT_COMMAND_COUNT,
    acceptedCommands: DEFAULT_COMMAND_COUNT,
    appliedCount: DEFAULT_COMMAND_COUNT,
    blockedCount: 0,
    duplicateCount: 0,
    lostCount: 0,
    nativeAckP95Ms,
    projectionP95Ms: 1,
    frameP95Ms,
    frameP99Ms: frameP95Ms + 5,
    framesOver50Ms: 0,
    framesOver100Ms: 0,
    correctnessFailures: 0,
    nativeSolTopologyMatch: true,
  }
}

function passingResults() {
  const matrix = DEFAULT_TAB_COUNTS.map((tabCount) => ({
    id: `mutation-${tabCount}`,
    kind: 'matrix',
    tabCount,
    failures: [],
    rawBudgetFailures: [],
    newTab: passingCommand(tabCount === 70 ? 4 : 3, tabCount === 70 ? 16 : 12),
    close: passingCommand(tabCount === 70 ? 3 : 2, tabCount === 70 ? 15 : 11),
  }))
  return [
    ...matrix,
    {
      id: 'focus-warm',
      kind: 'focus',
      warm: true,
      focus: {
        correctnessFailures: 0,
        focusedAddressBar: true,
        immediateTypingAttempted: true,
        immediateTypingPreserved: true,
        frameP95Ms: 12,
        frameP99Ms: 18,
      },
    },
    {
      id: 'focus-cold',
      kind: 'focus',
      warm: false,
      focus: {
        correctnessFailures: 0,
        focusedAddressBar: true,
        immediateTypingAttempted: true,
        immediateTypingPreserved: true,
        frameP95Ms: 13,
        frameP99Ms: 19,
      },
    },
    {
      id: 'blocked-close',
      kind: 'blocked-close',
      blockedClose: {
        correctnessFailures: 0,
        dialogSeen: true,
        dialogType: 'beforeunload',
        cardinalityPreserved: true,
        activeTabPreserved: true,
        closingTabPreserved: true,
      },
    },
    {
      id: 'recently-closed-restore',
      kind: 'restore',
      restore: {
        correctnessFailures: 0,
        exactCloseCardinality: true,
        exactRestoreCardinality: true,
        restoredSameTabId: true,
        restoredUrlMatches: true,
        restoredTitleMatches: true,
        restoredActive: true,
      },
    },
  ]
}

test('tab-mutation runtime regression plan contains the complete real matrix and probes', () => {
  const plan = buildTabMutationScenarioPlan()
  const matrix = plan.filter((scenario) => scenario.kind === 'matrix')
  assert.deepEqual(matrix.map((scenario) => scenario.tabCount), [1, 30, 40, 70])
  for (const scenario of matrix) {
    assert.equal(scenario.commandCount, 20)
    assert.deepEqual(
      scenario.args.slice(scenario.args.indexOf('--blank-create-count'), scenario.args.indexOf('--blank-create-count') + 2),
      ['--blank-create-count', '20'],
    )
    assert.deepEqual(
      scenario.args.slice(scenario.args.indexOf('--close-active-count'), scenario.args.indexOf('--close-active-count') + 2),
      ['--close-active-count', '20'],
    )
    assert.ok(scenario.args.includes('deterministic'))
  }
  assert.deepEqual(
    plan.filter((scenario) => scenario.kind !== 'matrix').map((scenario) => scenario.id),
    ['focus-warm', 'focus-cold', 'blocked-close', 'recently-closed-restore'],
  )
  assert.ok(plan.find((scenario) => scenario.id === 'focus-cold')?.args.includes('--disable-warm-newtab'))
})

test('tab-mutation runtime regression accepts a complete passing result', () => {
  assert.deepEqual(evaluateTabMutationRegression(passingResults()), [])
})

test('tab-mutation runtime regression fails every latency gate and missing samples', () => {
  const results = passingResults()
  const one = results.find((result) => result.id === 'mutation-1') as ReturnType<typeof passingResults>[number]
  assert.ok('newTab' in one && 'close' in one)
  one.newTab.frameP95Ms = 50.1
  one.newTab.frameP99Ms = 80.1
  one.newTab.framesOver50Ms = 3
  one.newTab.framesOver100Ms = 1
  one.close.nativeAckP95Ms = 10.1
  one.close.projectionP95Ms = 8.1
  one.close.frameP95Ms = Number.NaN

  const failures = evaluateTabMutationRegression(results)
  assert.ok(failures.some((failure) => failure.includes('newTab.frameP95Ms 50.1 exceeds 50')))
  assert.ok(failures.some((failure) => failure.includes('newTab.frameP99Ms 80.1 exceeds 80')))
  assert.ok(failures.some((failure) => failure.includes('newTab.framesOver50Ms 3 exceeds 2')))
  assert.ok(failures.some((failure) => failure.includes('newTab.framesOver100Ms 1 exceeds 0')))
  assert.ok(failures.some((failure) => failure.includes('close.nativeAckP95Ms 10.1 exceeds 10')))
  assert.ok(failures.some((failure) => failure.includes('close.projectionP95Ms 8.1 exceeds 8')))
  assert.ok(failures.some((failure) => failure.includes('close.frameP95Ms missing required sample')))
})

test('tab-mutation runtime regression enforces exact cardinality and 1-to-70 scaling', () => {
  const results = passingResults()
  const seventy = results.find((result) => result.id === 'mutation-70') as ReturnType<typeof passingResults>[number]
  assert.ok('newTab' in seventy && 'close' in seventy)
  seventy.newTab.appliedCount = 19
  seventy.close.nativeAckP95Ms = 9

  const failures = evaluateTabMutationRegression(results)
  assert.ok(failures.some((failure) => failure.includes('mutation-70.newTab.appliedCount 19 != 20')))
  assert.ok(failures.some((failure) => failure.includes('close.nativeAckP95Ms 70-tab 9 exceeds 1-tab scaling limit 7.70')))
})

test('package scripts expose the real tab-mutation E2E regression lane', () => {
  const packageJson = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'))
  assert.equal(
    packageJson.scripts['test:e2e:tab-mutation-performance'],
    'node scripts/run-tab-mutation-performance-regression.mjs',
  )
  const makefile = readFileSync(resolve(import.meta.dirname, '../../../Makefile'), 'utf8')
  assert.match(
    makefile,
    /test-e2e: ## Run the Sol tab-mutation performance E2E regression matrix\n\tcd \$\(SOL_DIR\) && \$\(PNPM\) test:e2e:tab-mutation-performance/,
  )
})

test('tab-mutation runner accepts the pnpm argument separator', () => {
  const result = spawnSync(
    process.execPath,
    [
      resolve(import.meta.dirname, '../../scripts/run-tab-mutation-performance-regression.mjs'),
      '--',
      '--dry-run',
      '--json',
      '--tab-counts',
      '1',
      '--commands',
      '2',
      '--matrix-only',
    ],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  const plan = JSON.parse(result.stdout)
  assert.deepEqual(plan.tabCounts, [1])
  assert.equal(plan.commandCount, 2)
})
