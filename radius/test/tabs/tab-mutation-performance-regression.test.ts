import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  DEFAULT_COMMAND_COUNT,
  DEFAULT_RUN_COUNT,
  DEFAULT_TAB_COUNTS,
  aggregateTabMutationScenarioRuns,
  buildTabMutationScenarioPlan,
  evaluateTabMutationRegression,
  partitionTabMutationFailures,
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
    nativeRadiusTopologyMatch: true,
    compactAckCount: DEFAULT_COMMAND_COUNT,
    nativeMutationBatches: DEFAULT_COMMAND_COUNT,
    observerEventCount: DEFAULT_COMMAND_COUNT,
    observerEvents: DEFAULT_COMMAND_COUNT,
    snapshotEventCount: 1,
    staleAcceptedEchoes: 0,
    synchronousPayloadViolationCount: 0,
    synchronousFullSnapshotPayloads: 0,
  }
}

const passingChatFocus = {
  correctnessFailures: 0,
  scenarioNames: [
    'command-n-grouped-chat-create',
    'ctrl-tab-conversation-commit',
    'click-conversation-tab',
    'reclick-active-conversation-tab',
    'rapid-chat-focus-handoff',
    'split-chat-cell-1',
    'split-chat-cell-2',
  ],
  focusLatencyP95Ms: 24,
  readyHandoffP95Ms: 1,
  frameP95Ms: 18,
  frameP99Ms: 24,
}

function passingResults() {
  const freshMatrix = DEFAULT_TAB_COUNTS.map((tabCount) => ({
    id: `mutation-${tabCount}`,
    kind: 'matrix',
    profile: 'fresh',
    tabCount,
    failures: [],
    rawBudgetFailures: [],
    newTab: passingCommand(tabCount === 70 ? 4 : 3, tabCount === 70 ? 16 : 12),
    close: passingCommand(tabCount === 70 ? 3 : 2, tabCount === 70 ? 15 : 11),
  }))
  const restoredMatrix = DEFAULT_TAB_COUNTS.map((tabCount) => ({
    id: `session-restored-${tabCount}`,
    kind: 'matrix',
    profile: 'restored',
    restoredTabCount: tabCount,
    tabCount,
    failures: [],
    rawBudgetFailures: [],
    newTab: passingCommand(tabCount === 70 ? 4 : 3, tabCount === 70 ? 16 : 12),
    close: passingCommand(tabCount === 70 ? 3 : 2, tabCount === 70 ? 15 : 11),
  }))
  return [
    ...freshMatrix,
    ...restoredMatrix,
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
      chatFocus: { ...passingChatFocus },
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
      chatFocus: { ...passingChatFocus },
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
        restoredSameTabId: false,
        restoredFreshTabId: true,
        restoreTokenConsistency: true,
        restoredIdentityMatchesPolicy: true,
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
  assert.deepEqual(
    matrix.map((scenario) => [scenario.profile, scenario.tabCount]),
    [
      ['fresh', 1],
      ['fresh', 30],
      ['fresh', 40],
      ['fresh', 70],
      ['restored', 1],
      ['restored', 30],
      ['restored', 40],
      ['restored', 70],
    ],
  )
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
  assert.ok(plan.find((scenario) => scenario.id === 'focus-warm')?.args.includes('--enable-warm-newtab'))
  assert.ok(plan.find((scenario) => scenario.id === 'focus-cold')?.args.includes('--disable-warm-newtab'))
  assert.ok(plan.find((scenario) => scenario.id === 'focus-warm')?.args.includes('--probe-chat-focus'))
  assert.ok(plan.find((scenario) => scenario.id === 'focus-cold')?.args.includes('--probe-chat-focus'))
  assert.equal(DEFAULT_RUN_COUNT, 5)
})

test('tab-mutation runtime regression can run release probes without repeating the matrix', () => {
  const plan = buildTabMutationScenarioPlan({ probesOnly: true })

  assert.deepEqual(
    plan.map((scenario) => scenario.id),
    ['focus-warm', 'focus-cold', 'blocked-close', 'recently-closed-restore'],
  )
})

test('tab-mutation runtime regression covers packaged secondary and private profiles', () => {
  const plan = buildTabMutationScenarioPlan({
    tabCounts: [30],
    profilesOnly: true,
  })

  assert.deepEqual(plan.map((scenario) => scenario.id), [
    'profile-secondary-30',
    'profile-private-30',
  ])
  assert.deepEqual(plan.map((scenario) => scenario.profile), ['secondary', 'private'])
  assert.ok(plan.every((scenario) => scenario.args.includes('--profile-variant')))
})

test('tab-mutation runtime regression covers app-startup restored sessions', () => {
  const plan = buildTabMutationScenarioPlan({
    tabCounts: [1, 30],
    restoredOnly: true,
  })

  assert.deepEqual(plan.map((scenario) => scenario.id), [
    'session-restored-1',
    'session-restored-30',
  ])
  assert.ok(plan.every((scenario) => scenario.args.includes('--restored-tab-count')))

  const benchmark = readFileSync(
    resolve(import.meta.dirname, '../../scripts/radius-multitab-benchmark.mjs'),
    'utf8',
  )
  assert.match(benchmark, /join\(userDataDir, 'Partitions', partitionName\)/)
  assert.match(
    benchmark,
    /join\(sessionStoragePath, 'BrowserTabSession\.json'\)[\s\S]*?version: 3/,
    'restored performance fixtures must seed the native persistent Session store',
  )
})

test('probe-only evaluation does not require the tab-count matrix', () => {
  const failures = evaluateTabMutationRegression(
    passingResults().filter((result) => result.kind !== 'matrix'),
    {
      probesOnly: true,
    },
  )

  assert.deepEqual(failures, [])
})

test('five-run aggregation reports variance and outliers while gating the p95 run', () => {
  const scenario = buildTabMutationScenarioPlan({ tabCounts: [70], matrixOnly: true })[0]
  const summaries = [3, 3.1, 3.2, 3.3, 9].map((nativeAckP95Ms) => ({
    id: scenario.id,
    kind: 'matrix',
    tabCount: 70,
    failures: [],
    rawBudgetFailures: [],
    newTab: passingCommand(3, 12),
    close: passingCommand(nativeAckP95Ms, 14),
  }))
  const aggregate = aggregateTabMutationScenarioRuns(scenario, summaries)

  assert.equal(aggregate.runCount, 5)
  assert.equal(aggregate.close.nativeAckP95Ms, 9)
  assert.deepEqual(aggregate.close.distributions.nativeAckP95Ms.outliers, [9])
  assert.ok(aggregate.close.distributions.nativeAckP95Ms.standardDeviation > 0)
})

test('tab-mutation runtime regression accepts a complete passing result', () => {
  assert.deepEqual(evaluateTabMutationRegression(passingResults()), [])
})

test('tab-mutation runtime regression gates every chat-focus route', () => {
  const results = passingResults()
  const focus = results.find((result) => result.id === 'focus-cold')
  assert.ok(focus && 'chatFocus' in focus)
  focus.chatFocus.scenarioNames = focus.chatFocus.scenarioNames.filter(
    (scenarioName) => scenarioName !== 'ctrl-tab-conversation-commit',
  )
  focus.chatFocus.correctnessFailures = 1

  const failures = evaluateTabMutationRegression(results)
  assert.ok(failures.includes('focus-cold.chatFocus.correctnessFailures must be 0'))
  assert.ok(failures.includes('focus-cold.chatFocus missing ctrl-tab-conversation-commit'))
})

test('recently closed restore validates lifecycle identity policy instead of requiring a stale tab id', () => {
  const results = passingResults()
  const scenario = results.find((result) => result.id === 'recently-closed-restore')
  assert.ok(scenario && 'restore' in scenario)
  assert.equal(scenario.restore.restoredSameTabId, false)
  assert.equal(scenario.restore.restoredFreshTabId, true)
  assert.deepEqual(evaluateTabMutationRegression(results), [])

  scenario.restore.restoreTokenConsistency = false
  assert.ok(
    evaluateTabMutationRegression(results).includes(
      'recently-closed-restore did not restore the tab with the expected lifecycle identity',
    ),
  )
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
  assert.ok(failures.some((failure) => failure.includes('fresh.close.nativeAckP95Ms 70-tab 9 exceeds 1-tab scaling limit 7.70')))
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
    /test-e2e: ## Run the Radius tab-mutation performance E2E regression matrix\n\tcd \$\(RADIUS_DIR\) && \$\(PNPM\) test:e2e:tab-mutation-performance/,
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
  assert.equal(plan.runCount, 5)
})

test('correctness failures that mention "exceeds" are never treated as budgets', () => {
  const partitioned = partitionTabMutationFailures([
    'fresh.matrix-20.close.snapshotEventCount 3 exceeds nativeMutationBatches 2',
    'fresh.matrix-20.close.observerEvents 4 != nativeMutationBatches 2',
    'fresh.matrix-20.newTab.ackP95Ms 283 exceeds 50',
    'fresh.close.nativeAckP95Ms 70-tab 9 exceeds 1-tab scaling limit 7.70',
  ])
  assert.deepEqual(partitioned.correctness, [
    'fresh.matrix-20.close.snapshotEventCount 3 exceeds nativeMutationBatches 2',
    'fresh.matrix-20.close.observerEvents 4 != nativeMutationBatches 2',
  ])
  assert.deepEqual(partitioned.budget, [
    'fresh.matrix-20.newTab.ackP95Ms 283 exceeds 50',
    'fresh.close.nativeAckP95Ms 70-tab 9 exceeds 1-tab scaling limit 7.70',
  ])
})

test('budget failures are separated from correctness failures for diagnostic runtimes', () => {
  const partitioned = partitionTabMutationFailures([
    'fresh.matrix-20.newTab.ackP95Ms 283 exceeds 50',
    'fresh.matrix-20: benchmark budget failure: frame p95 over budget',
    'fresh.matrix-20.close.lostCount must be 0, got 2',
    'focus-cold missing required scenario',
    'restored.matrix-20.newTab.ackP95Ms missing required sample',
  ])
  assert.deepEqual(partitioned.budget, [
    'fresh.matrix-20.newTab.ackP95Ms 283 exceeds 50',
    'fresh.matrix-20: benchmark budget failure: frame p95 over budget',
  ])
  assert.deepEqual(partitioned.correctness, [
    'fresh.matrix-20.close.lostCount must be 0, got 2',
    'focus-cold missing required scenario',
    'restored.matrix-20.newTab.ackP95Ms missing required sample',
  ])
})
