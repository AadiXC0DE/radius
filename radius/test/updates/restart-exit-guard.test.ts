import assert from 'node:assert/strict'
import test from 'node:test'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createShipItProofReader, UpdateRestartExitGuard, type RestartExitProof, type RestartExitProofReader } from '../../src/main/lib/updates/restart-exit-guard'

const baseline: RestartExitProof = {
  targetBundlePath: '/Applications/Radius.app', updateBundlePath: '/cache/update/Radius.app',
  bundleIdentifier: 'com.inspector.radiusbrowser', version: '2.0.0', useUpdateBundleName: false,
  launchAfterInstallation: false, device: '1', inode: '10', fingerprint: 'before',
}
const armed: RestartExitProof = { ...baseline, launchAfterInstallation: true, inode: '11', fingerprint: 'after' }

function fixture(reader?: RestartExitProofReader, verificationTimeoutMs?: number) {
  let proof: RestartExitProof | null = { ...baseline }
  let requests = 0, exits = 0, prevented = 0, reads = 0, failures = 0
  const guard = new UpdateRestartExitGuard({
    readProof: async (version, signal) => { reads++; return reader ? reader(version, signal) : proof },
    requestQuit: () => { requests++ }, forceExit: () => { exits++ }, readTimeoutMs: 15, exitTimeoutMs: 70,
    verificationFailed: () => { failures++ }, verificationTimeoutMs,
  })
  return { guard, event: { preventDefault: () => { prevented++ } },
    setProof: (next: RestartExitProof | null) => { proof = next },
    get requests() { return requests }, get exits() { return exits },
    get prevented() { return prevented }, get reads() { return reads },
    get failures() { return failures },
  }
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 1_000
  while (!predicate() && Date.now() < deadline) await delay(2)
  assert.ok(predicate(), 'condition should settle')
}

test('ordinary quit is blocked during staging, including while baseline capture is pending', async t => {
  let resolve!: (proof: RestartExitProof) => void
  const f = fixture(() => new Promise(r => { resolve = r }))
  t.after(() => f.guard.disarm())
  const arming = f.guard.arm('2.0.0')
  assert.equal(f.guard.beforeQuit(f.event), true)
  await delay(0)
  resolve(baseline)
  await arming
  assert.equal(f.guard.beforeQuit(f.event), true)
  assert.equal(f.requests, 0)
  assert.equal(f.exits, 0)
})

test('qualified false proof cannot release a late ordinary quit; native quit retries after the write', async t => {
  const f = fixture()
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff()
  assert.equal(f.guard.beforeQuit(f.event), true)
  await delay(25)
  assert.equal(f.requests, 0)
  assert.equal(f.exits, 0)
  f.setProof(armed)
  assert.equal(f.guard.beforeQuit(f.event), true)
  await until(() => f.requests === 1)
  assert.equal(f.guard.beforeQuit(f.event), false)
})

test('fresh same-identity atomic false-to-true proof forces exit despite hanging cleanup', async t => {
  const f = fixture()
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff()
  f.setProof(armed)
  f.guard.beforeQuit(f.event)
  await until(() => f.requests === 1)
  assert.equal(f.exits, 0)
  await until(() => f.exits === 1)
  assert.equal(f.requests, 1)
  assert.equal(f.guard.beforeQuit(f.event), false)
})

test('simultaneous quit callbacks are single-flight; native quit during an old false read retries', async t => {
  let calls = 0, resolve!: (proof: RestartExitProof) => void
  const f = fixture(async () => {
    calls++
    if (calls === 1) return baseline
    if (calls === 2) return new Promise(r => { resolve = r })
    return armed
  })
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff()
  f.guard.beforeQuit(f.event)
  await delay(0)
  for (let i = 0; i < 10; i++) f.guard.beforeQuit(f.event)
  assert.equal(calls, 2)
  resolve(baseline)
  await until(() => f.requests === 1)
  assert.equal(calls, 3)
})

for (const mode of ['null', 'throw', 'timeout'] as const) test(`a transient ${mode} read retries without another quit event`, async t => {
  let calls = 0
  const f = fixture(async () => {
    if (++calls === 1) return baseline
    if (calls === 2) {
      if (mode === 'throw') throw new Error('temporary read failure')
      if (mode === 'timeout') return new Promise(() => {})
      return null
    }
    return armed
  }, 200)
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff()
  f.guard.beforeQuit(f.event) // The only native quit event.
  await until(() => f.exits === 1)
  assert.equal(f.requests, 1)
  assert.equal(f.failures, 0)
  assert.equal(f.prevented, 1)
})

test('persistent proof failure ends the bounded attempt without speculative quit or exit', async t => {
  let calls = 0
  const f = fixture(async () => ++calls === 1 ? baseline : null, 60)
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff(); f.guard.beforeQuit(f.event)
  await until(() => f.failures === 1)
  const reads = f.reads
  await delay(40)
  assert.equal(f.reads, reads, 'retry timer must retire with the attempt')
  assert.equal(f.requests, 0)
  assert.equal(f.exits, 0)
  assert.equal(f.guard.beforeQuit(f.event), false)
})

for (const [name, value] of [
  ['old true', armed], ['absent', null], ['wrong version', { ...baseline, version: '3.0.0' }],
  ['wrong identifier', { ...baseline, bundleIdentifier: 'other.app' }],
] as const) {
  test(`${name} baseline falls back to normal SDK quit after handoff, never forced exit`, async t => {
    const f = fixture()
    t.after(() => f.guard.disarm())
    f.setProof(value)
    await f.guard.arm('2.0.0')
    assert.equal(f.guard.beforeQuit(f.event), true)
    f.guard.noteNativeHandoff()
    assert.equal(f.guard.beforeQuit(f.event), false)
    await delay(85)
    assert.equal(f.requests, 0)
    assert.equal(f.exits, 0)
  })
}

for (const [name, value] of [
  ['wrong request', { ...armed, updateBundlePath: '/different/Radius.app' }],
  ['wrong target', { ...armed, targetBundlePath: '/another/Radius.app' }],
  ['wrong version', { ...armed, version: '3.0.0' }],
  ['same inode', { ...armed, inode: baseline.inode }],
  ['same content fingerprint', { ...armed, fingerprint: baseline.fingerprint }],
  ['absent request', null],
] as const) {
  test(`${name} after handoff neither releases quit nor forces exit`, async t => {
    const f = fixture()
    t.after(() => f.guard.disarm())
    await f.guard.arm('2.0.0')
    f.guard.noteNativeHandoff()
    f.setProof(value)
    f.guard.beforeQuit(f.event)
    await delay(85)
    assert.equal(f.requests, 0)
    assert.equal(f.exits, 0)
  })
}

test('hanging and throwing baseline reads are bounded and late results cannot qualify', async t => {
  let resolve!: (proof: RestartExitProof) => void
  let signal!: AbortSignal
  const f = fixture((_version, s) => { signal = s; return new Promise(r => { resolve = r }) })
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  assert.ok(signal.aborted)
  resolve(baseline)
  await delay(0)
  f.guard.noteNativeHandoff()
  assert.equal(f.guard.beforeQuit(f.event), false)
  const broken = fixture(async () => { throw new Error('read failed') })
  t.after(() => broken.guard.disarm())
  await broken.guard.arm('2.0.0')
  broken.guard.noteNativeHandoff()
  assert.equal(broken.guard.beforeQuit(broken.event), false)
})

test('disarm fences late verification and clears an already armed watchdog', async t => {
  let calls = 0, resolve!: (proof: RestartExitProof) => void
  const f = fixture(async () => ++calls === 1 ? baseline : new Promise(r => { resolve = r }))
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff()
  f.guard.beforeQuit(f.event)
  await delay(0)
  f.guard.disarm()
  resolve(armed)
  await delay(85)
  assert.equal(f.requests, 0)
  assert.equal(f.exits, 0)
  const g = fixture()
  t.after(() => g.guard.disarm())
  await g.guard.arm('2.0.0')
  g.guard.noteNativeHandoff(); g.setProof(armed); g.guard.beforeQuit(g.event)
  await until(() => g.requests === 1)
  g.guard.disarm()
  await delay(85)
  assert.equal(g.exits, 0)
})

test('revalidation failure, replacement, or read timeout cancels forced exit', async t => {
  for (const value of [null, { ...armed, inode: '12' }, { ...armed, launchAfterInstallation: false }]) {
    const f = fixture()
    t.after(() => f.guard.disarm())
    await f.guard.arm('2.0.0')
    f.guard.noteNativeHandoff(); f.setProof(armed); f.guard.beforeQuit(f.event)
    await until(() => f.requests === 1)
    f.setProof(value)
    await delay(90)
    assert.equal(f.exits, 0)
  }
  let calls = 0
  const f = fixture(async () => ++calls === 1 ? baseline : calls === 2 ? armed : new Promise(() => {}))
  t.after(() => f.guard.disarm())
  await f.guard.arm('2.0.0')
  f.guard.noteNativeHandoff(); f.guard.beforeQuit(f.event)
  await until(() => f.requests === 1)
  await delay(90)
  assert.equal(f.exits, 0)
})

test('production reader qualifies only bounded regular JSON and the accepted canonical bundle', { skip: process.platform !== 'darwin' }, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'restart-exit-proof-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const target = join(root, 'Applications', 'Radius.app')
  const update = join(root, 'staged', 'Radius.app')
  const cache = join(root, 'Library', 'Caches', 'com.inspector.radiusbrowser.ShipIt')
  await Promise.all([fs.mkdir(target, { recursive: true }), fs.mkdir(join(update, 'Contents'), { recursive: true }), fs.mkdir(cache, { recursive: true })])
  const infoPath = join(update, 'Contents', 'Info.plist')
  const metadata = { CFBundleIdentifier: baseline.bundleIdentifier, CFBundleShortVersionString: '2.0.0' }
  await fs.writeFile(infoPath, JSON.stringify(metadata))
  const statePath = join(cache, 'ShipItState.plist')
  const request = { targetBundleURL: pathToFileURL(target).href, updateBundleURL: pathToFileURL(update).href,
    bundleIdentifier: baseline.bundleIdentifier, launchAfterInstallation: false, useUpdateBundleName: false }
  await fs.writeFile(statePath, JSON.stringify(request))
  const read = createShipItProofReader({ targetBundlePath: target, homeDirectory: root })
  const signal = new AbortController().signal
  const before = await read('2.0.0', signal)
  assert.ok(before)
  assert.equal(before.targetBundlePath, await fs.realpath(target))
  assert.equal(before.launchAfterInstallation, false)
  assert.equal(await read('3.0.0', signal), null)
  await fs.writeFile(join(cache, 'replacement'), JSON.stringify({ ...request, launchAfterInstallation: true }))
  await fs.rename(join(cache, 'replacement'), statePath)
  const after = await read('2.0.0', signal)
  assert.ok(after)
  assert.notEqual(after.inode, before.inode)
  assert.notEqual(after.fingerprint, before.fingerprint)
  assert.equal(after.launchAfterInstallation, true)
  for (const patch of [
    { bundleIdentifier: 'wrong.app' }, { updateBundleURL: 'https://example.invalid/update' },
    { targetBundleURL: request.updateBundleURL }, { launchAfterInstallation: 'true' },
  ]) {
    await fs.writeFile(statePath, JSON.stringify({ ...request, ...patch }))
    assert.equal(await read('2.0.0', signal), null)
  }
  await fs.writeFile(statePath, Buffer.alloc(65 * 1024, ' '))
  assert.equal(await read('2.0.0', signal), null)
  await fs.unlink(statePath)
  await fs.symlink(infoPath, statePath)
  assert.equal(await read('2.0.0', signal), null)
  await fs.unlink(statePath)
  await fs.mkdir(statePath)
  assert.equal(await read('2.0.0', signal), null)
})
