import assert from 'node:assert/strict'
import test from 'node:test'
import { ImportProgress } from '../../src/main/features/settings/import-data/progress'
import { runSpaceImportStages } from '../../src/main/features/settings/import-data/space-import-stages'

test('a rejected sign-in attempt cannot publish Spaces or restorable tabs', async () => {
  let writes = 0
  const result = await runSpaceImportStages(new ImportProgress(), 'Work', {
    signIns: async () => { throw new Error('secret internal diagnostic') },
    spaces: async () => { writes++; return { label: 'Tabs', count: 8, warnings: [] } },
  })
  assert.equal(writes, 0)
  assert.equal(result.count, 0)
  assert.equal(result.retryable, true)
  assert.deepEqual(result.warnings, ['Couldn’t finish sign-ins.'])
})

test('partially imported cookies block publication and retry completes the dependency first', async () => {
  const progress = new ImportProgress()
  const events: string[] = []
  let attempts = 0
  const stages = {
    signIns: async () => {
      events.push('sign-ins')
      return { label: 'Sign-ins', count: 1, warnings: ++attempts === 1 ? ['Some sign-ins failed.'] : [] }
    },
    spaces: async () => { events.push('spaces'); return { label: 'Tabs', count: 8, warnings: [] } },
  }
  const partial = await runSpaceImportStages(progress, 'Work', stages)
  assert.deepEqual(events, ['sign-ins'])
  assert.equal(partial.count, 1)
  assert.equal(partial.retryable, true)
  const complete = await runSpaceImportStages(progress, 'Work', stages)
  assert.deepEqual(events, ['sign-ins', 'sign-ins', 'spaces'])
  assert.deepEqual(complete.warnings, [])
  assert.equal(complete.count, 9, 'replayed cookie upserts are not counted twice')
  await runSpaceImportStages(progress, 'Work', stages)
  assert.deepEqual(events, ['sign-ins', 'sign-ins', 'spaces'], 'completed stages are not replayed')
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

test('zero cookies is a successful prerequisite but terminal failures never bypass it', async () => {
  let writes = 0
  const spaces = async () => { writes++; return { label: 'Tabs', count: 1, warnings: [] } }
  await runSpaceImportStages(new ImportProgress(), 'Empty cookies', {
    signIns: async () => ({ label: 'Sign-ins', count: 0, warnings: [] }), spaces,
  })
  assert.equal(writes, 1)
  const progress = new ImportProgress()
  let reads = 0
  const signIns = async () => {
    reads++
    return { label: 'Sign-ins', count: 0, warnings: ['Unsupported sign-in store'], retryable: false }
  }
  await runSpaceImportStages(progress, 'Unsupported', { signIns, spaces })
  await runSpaceImportStages(progress, 'Unsupported', { signIns, spaces })
  assert.equal(reads, 1)
  assert.equal(writes, 1)
})
