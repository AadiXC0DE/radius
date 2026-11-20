import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const hash = value => createHash('sha256').update(value).digest('hex')

// The renderer ID names a retained Space runtime, not necessarily the physical
// window a user closes. Resolve through the real production owner; no mirrored
// test-side window/tab registry and no change to native close/quit behavior.
export const physicalSurfaceCloseSeam = `
globalThis.__radiusPhysicalSurfaceForTest = id => {
  const runtime = BrowserWindow.fromId(id);
  if (!runtime || runtime.isDestroyed()) throw Error('Missing Space runtime');
  const host = profileSpaceHost(runtime);
  if (!host || host.isDestroyed()) throw Error('Missing physical surface');
  return host.id;
};
`

export async function instrumentPhysicalSurfaceClose(radiusRoot, runDir, fixture) {
  const original = join(radiusRoot, 'out/main/main.js')
  const source = await readFile(original, 'utf8')
  const instrumented = source + physicalSurfaceCloseSeam
  const copy = join(dirname(original), `.physical-close-${runDir.split('/').at(-1)}.mjs`)
  const retainedCopy = join(runDir, 'physical-close-main.mjs')
  const receipt = { original, sourceSha256: hash(source), copy, retainedCopy,
    instrumentedSha256: hash(instrumented), seam: physicalSurfaceCloseSeam }
  await writeFile(retainedCopy, instrumented, { flag: 'wx' })
  fixture.bootstrap = join(runDir, 'bootstrap.mjs')
  await writeFile(fixture.bootstrap, `import {app} from 'electron';app.setAppPath(${JSON.stringify(radiusRoot)});await import(${JSON.stringify(copy)});\n`)
  await writeFile(join(runDir, 'physical-close-instrumentation.json'), JSON.stringify(receipt, null, 2))
  // Publish the executable last: failure to write its retained proof/bootstrap
  // must not leave an untracked runnable copy next to the product bundle.
  await writeFile(copy, instrumented, { flag: 'wx' })
  return receipt
}

export async function closePhysicalSurface(app, runtimeId) {
  assert(Number.isSafeInteger(runtimeId) && runtimeId > 0)
  const hostId = await app.main(`return __radiusPhysicalSurfaceForTest(${runtimeId})`)
  assert(Number.isSafeInteger(hostId) && hostId > 0)
  await app.closeSurface(hostId)
}

export async function cleanupPhysicalSurfaceClose(receipt, processes) {
  if (processes.some(app => !app.exit)) return false
  assert.equal(hash(await readFile(receipt.retainedCopy)), receipt.instrumentedSha256,
    'Preserve the exact executable until its durable proof copy is verified')
  await unlink(receipt.copy)
  return true
}
