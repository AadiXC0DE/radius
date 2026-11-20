import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { physicalSurfaceCloseSeam, instrumentPhysicalSurfaceClose, closePhysicalSurface, cleanupPhysicalSurfaceClose } from '../lib/physical-surface-close-fixture.mjs'

test('actual generated seam resolves a retained Space runtime to its production physical host', async () => {
  const runtime = { id: 11, isDestroyed: () => false }
  const host = { id: 22, isDestroyed: () => false }
  const calls = []
  const context = vm.createContext({ BrowserWindow: { fromId: id => id === 11 ? runtime : null },
    profileSpaceHost: candidate => { assert.equal(candidate, runtime); return host } })
  vm.runInContext(physicalSurfaceCloseSeam, context)
  const app = { main: expression => vm.runInContext(expression.replace(/^return /, ''), context),
    closeSurface: id => { calls.push(id) } }
  await closePhysicalSurface(app, runtime.id)
  assert.deepEqual(calls, [host.id], 'Never close the retained runtime in place of its physical window')
  await assert.rejects(closePhysicalSurface(app, 99), /Missing Space runtime/)
  assert.deepEqual(calls, [host.id])
})

test('generated seam preserves legacy host identity and refuses a destroyed host', () => {
  const runtime = { id: 11, isDestroyed: () => false }
  const context = vm.createContext({ BrowserWindow: { fromId: () => runtime }, profileSpaceHost: () => runtime })
  vm.runInContext(physicalSurfaceCloseSeam, context)
  assert.equal(context.__radiusPhysicalSurfaceForTest(11), 11)
  context.profileSpaceHost = () => ({ id: 22, isDestroyed: () => true })
  assert.throws(() => context.__radiusPhysicalSurfaceForTest(11), /Missing physical surface/)
})

test('instrumentation retains exact source and removes only inactive executable copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'physical-close-fixture-'))
  try {
    await mkdir(join(root, 'out/main'), { recursive: true })
    const runDir = join(root, 'run'), fixture = {}
    await mkdir(runDir)
    await writeFile(join(root, 'out/main/main.js'), '// exact built main\n')
    const receipt = await instrumentPhysicalSurfaceClose(root, runDir, fixture)
    assert.equal(await readFile(receipt.copy, 'utf8'), '// exact built main\n' + physicalSurfaceCloseSeam)
    assert.equal(await cleanupPhysicalSurfaceClose(receipt, [{ exit: null }]), false)
    assert.equal(await readFile(receipt.copy, 'utf8'), await readFile(receipt.retainedCopy, 'utf8'))
    assert.equal(await cleanupPhysicalSurfaceClose(receipt, [{ exit: { code: 0 } }]), true)
    await assert.rejects(readFile(receipt.copy), { code: 'ENOENT' })
    assert.equal(await readFile(join(root, 'out/main/main.js'), 'utf8'), '// exact built main\n')
    assert.equal(await readFile(receipt.retainedCopy, 'utf8'), '// exact built main\n' + physicalSurfaceCloseSeam)
  } finally { await rm(root, { recursive: true, force: true }) }
})
