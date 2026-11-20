import assert from 'node:assert/strict'
import test from 'node:test'
import { ImportProgress } from '../../src/main/features/settings/import-data/progress'
import { runSpaceImportStages } from '../../src/main/features/settings/import-data/space-import-stages'

test('a sign-in attempt that fails outright still brings in the Spaces and tabs', async () => {
  let writes = 0
  const result = await runSpaceImportStages(new ImportProgress(), 'Work', {
    signIns: async () => { throw new Error('secret internal diagnostic') },
    spaces: async () => { writes++; return { label: 'Tabs', count: 8, warnings: [] } },
  })
  assert.equal(writes, 1)
  assert.equal(result.count, 8)
  assert.equal(result.retryable, true)
  assert.deepEqual(result.warnings, ['Couldn’t finish sign-ins.'], 'the reason is never shown to the user')
})

test('cookies the browser refuses are reported beside the tabs, not instead of them', async () => {
  const events: string[] = []
  const progress = new ImportProgress()
  const stages = {
    signIns: async () => {
      events.push('sign-ins')
      return { label: 'Sign-ins', count: 8473, skipped: 3, warnings: ['Some sign-ins were rejected by the browser.'], retryable: false }
    },
    spaces: async () => { events.push('spaces'); return { label: 'Tabs', count: 40, warnings: [] } },
  }
  const result = await runSpaceImportStages(progress, 'Michael', stages)
  assert.deepEqual(events, ['sign-ins', 'spaces'])
  assert.equal(result.count, 8513)
  assert.equal(result.skipped, 3)
  assert.equal(result.retryable, false, 'refused cookies are refused again; this is a partial import, not a failed one')
  assert.deepEqual(result.warnings, ['Some sign-ins were rejected by the browser.'])
  await runSpaceImportStages(progress, 'Michael', stages)
  assert.deepEqual(events, ['sign-ins', 'spaces'], 'a terminal stage and a finished stage are not replayed')
})

test('retry reruns unfinished sign-ins without publishing the Spaces a second time', async () => {
  const progress = new ImportProgress()
  const events: string[] = []
  let attempts = 0
  const stages = {
    signIns: async () => {
      events.push('sign-ins')
      return { label: 'Sign-ins', count: 1, warnings: ++attempts === 1 ? ['The browser could not finish saving sign-ins. Try again.'] : [] }
    },
    spaces: async () => { events.push('spaces'); return { label: 'Tabs', count: 8, warnings: [] } },
  }
  const partial = await runSpaceImportStages(progress, 'Work', stages)
  assert.deepEqual(events, ['sign-ins', 'spaces'])
  assert.equal(partial.count, 9)
  assert.equal(partial.retryable, true)
  const complete = await runSpaceImportStages(progress, 'Work', stages)
  assert.deepEqual(events, ['sign-ins', 'spaces', 'sign-ins'])
  assert.deepEqual(complete.warnings, [])
  assert.equal(complete.count, 9, 'replayed cookie upserts are not counted twice')
})

test('retry after a Space write failure does not reread successful sign-ins', async () => {
  const progress = new ImportProgress()
  let reads = 0
  let writes = 0
  const stages = {
    signIns: async () => { reads++; return { label: 'Sign-ins', count: 2, warnings: [] } },
    spaces: async () => {
      if (++writes === 1) throw new Error('Native session store unavailable')
      return { label: 'Tabs', count: 8, warnings: [] }
    },
  }
  assert.equal((await runSpaceImportStages(progress, 'Work', stages)).retryable, true)
  const result = await runSpaceImportStages(progress, 'Work', stages)
  assert.equal(reads, 1)
  assert.equal(writes, 2)
  assert.equal(result.count, 10)
  assert.deepEqual(result.warnings, [])
})

test('every attempt is reported with its duration, and a thrown error with its cause', async () => {
  const reports: Array<{ id: string; step: string; failed: boolean; elapsedMs: number; count: number; error?: unknown }> = []
  const progress = new ImportProgress(report => reports.push(report))
  const cause = new Error('Native session store unavailable')
  await runSpaceImportStages(progress, 'Work', {
    signIns: async () => ({ label: 'Sign-ins', count: 2, warnings: [] }),
    spaces: async () => { throw cause },
  })
  await progress.stage('history:500', async () => ({ label: 'History', count: 500, warnings: [] }))
  assert.deepEqual(reports.map(({ id, step, failed, count }) => ({ id, step, failed, count })), [
    { id: 'sign-ins', step: 'sign-ins', failed: false, count: 2 },
    { id: 'spaces and tabs', step: 'spaces and tabs', failed: true, count: 0 },
    { id: 'history:500', step: 'history', failed: false, count: 500 },
  ])
  assert.equal(reports[1].error, cause)
  assert.ok(reports.every(report => Number.isInteger(report.elapsedMs) && report.elapsedMs >= 0))
  const broken = new ImportProgress(() => { throw new Error('telemetry is down') })
  assert.equal(await broken.stage('passwords', async () => ({ label: 'Passwords', count: 1, warnings: [] })), true,
    'a failing observer never fails the import')
})
