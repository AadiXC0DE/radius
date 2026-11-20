import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cleanupPrivateVetoInstrumentation } from '../lib/private-quit-radius-proof.mjs'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'private-veto-cleanup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const source = '/* owned generated test module */\n'
  const instrumentation = {
    copy: join(dir, 'executable.mjs'),
    retainedCopy: join(dir, 'retained.mjs'),
    instrumentedSha256: createHash('sha256').update(source).digest('hex'),
  }
  await writeFile(instrumentation.copy, source)
  await writeFile(instrumentation.retainedCopy, source)
  return { instrumentation, source }
}

test('both stopped app generations release only the executable sibling', async t => {
  const { instrumentation, source } = await fixture(t)
  assert.equal(await cleanupPrivateVetoInstrumentation(instrumentation,
    [{ exit: { code: 0 } }, { exit: { code: 0 } }]), true)
  await assert.rejects(readFile(instrumentation.copy), { code: 'ENOENT' })
  assert.equal(await readFile(instrumentation.retainedCopy, 'utf8'), source)
})

for (const activeIndex of [0, 1]) {
  test(`active generation ${activeIndex + 1} keeps both copies`, async t => {
    const { instrumentation, source } = await fixture(t)
    const processes = [{ exit: { code: 0 } }, { exit: { code: 0 } }]
    processes[activeIndex].exit = null
    assert.equal(await cleanupPrivateVetoInstrumentation(instrumentation, processes), false)
    assert.equal(await readFile(instrumentation.copy, 'utf8'), source)
    assert.equal(await readFile(instrumentation.retainedCopy, 'utf8'), source)
  })
}

test('a failed but stopped app also retains evidence and releases its executable', async t => {
  const { instrumentation, source } = await fixture(t)
  assert.equal(await cleanupPrivateVetoInstrumentation(instrumentation,
    [{ exit: { code: 17 } }]), true)
  await assert.rejects(readFile(instrumentation.copy), { code: 'ENOENT' })
  assert.equal(await readFile(instrumentation.retainedCopy, 'utf8'), source)
})

test('changed evidence prevents deletion of the executable', async t => {
  const { instrumentation, source } = await fixture(t)
  await writeFile(instrumentation.retainedCopy, 'different')
  await assert.rejects(cleanupPrivateVetoInstrumentation(instrumentation, []), /strictly equal/)
  assert.equal(await readFile(instrumentation.copy, 'utf8'), source)
})

test('missing evidence prevents deletion of the executable', async t => {
  const { instrumentation, source } = await fixture(t)
  await rm(instrumentation.retainedCopy)
  await assert.rejects(cleanupPrivateVetoInstrumentation(instrumentation, []), { code: 'ENOENT' })
  assert.equal(await readFile(instrumentation.copy, 'utf8'), source)
})
