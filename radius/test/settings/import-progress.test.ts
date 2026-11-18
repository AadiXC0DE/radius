import assert from 'node:assert/strict'
import test from 'node:test'
import { ImportProgress } from '../../src/main/features/settings/import-data/progress'

test('snapshot/upsert retries replace counts rather than counting the same records twice', async () => {
  const progress = new ImportProgress()
  await progress.stage('sign-ins', async () => ({ label: 'Sign-ins', count: 2, warnings: ['Incomplete'] }), { countMode: 'replace' })
  assert.equal(progress.result('Import').count, 2)
  await progress.stage('sign-ins', async () => ({ label: 'Sign-ins', count: 3, warnings: [] }), { countMode: 'replace' })
  assert.equal(progress.result('Import').count, 3)
})

test('resuming preserves completed stores and cumulative partial-write counts', async () => {
  const progress = new ImportProgress()
  let tabs = 0
  let secrets = 0
  const run = async () => {
    await progress.stage('tabs', async () => {
      tabs++
      return { label: 'Tabs', count: 4, warnings: [] }
    })
    await progress.stage('passwords', async () => {
      secrets++
      return {
        label: 'Passwords',
        count: secrets === 1 ? 2 : 1,
        warnings: secrets === 1 ? ['Permission denied'] : [],
      }
    })
  }
  await run()
  assert.equal(progress.result('Import').count, 6)
  assert.equal(progress.result('Import').retryable, true)
  await run()
  assert.equal(tabs, 1)
  assert.equal(secrets, 2)
  assert.equal(progress.result('Import').count, 7)
  assert.deepEqual(progress.result('Import').warnings, [])
})
test('exceptions do not discard completed work and unsupported stores are not rerun', async () => {
  const progress = new ImportProgress()
  let attempts = 0
  await progress.stage('tabs', async () => ({
    label: 'Tabs',
    count: 8,
    warnings: [],
  }))
  await progress.stage('extensions', async () => {
    throw new Error('Fixture error')
  })
  for (let i = 0; i < 2; i++)
    await progress.stage('unsupported', async () => {
      attempts++
      return {
        label: 'Unsupported',
        count: 0,
        warnings: ['Not supported'],
        retryable: false,
      }
    })
  assert.equal(progress.result('Import').count, 8)
  assert.equal(attempts, 1)
  assert.equal(progress.result('Import').warnings.length, 2)
})
