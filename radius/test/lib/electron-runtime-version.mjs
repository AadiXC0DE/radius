import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const exactForkVersion = /^\d+\.\d+\.\d+-sandbox\.\d+\.\d+\.\d+$/

// Read the manifest belonging to the app under test, not this helper's checkout
// or an environment-supplied expected version. Callers retain their own runtime
// path, build fingerprint, process containment and natural-exit checks.
export async function readExpectedElectronVersion(radiusRoot) {
  const manifest = JSON.parse(await readFile(join(radiusRoot, 'package.json'), 'utf8'))
  const version = manifest.devDependencies?.['@sandbox-technologies/electron']
  assert.equal(typeof version, 'string', 'The tested Radius manifest must pin the Electron fork')
  assert.match(version, exactForkVersion, 'Electron must be an exact sandbox release, not a range')
  assert.equal(manifest.devDependencies?.electron, `npm:@sandbox-technologies/electron@${version}`,
    'The direct Electron dependency and npm alias must pin the same release')
  return version
}

export function assertElectronRuntimeVersion(actual, expected) {
  assert.match(expected, exactForkVersion, 'Expected Electron version must be an exact sandbox release')
  assert.equal(actual, expected, 'Runtime must match the tested Radius manifest exact Electron dependency')
}
