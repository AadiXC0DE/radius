import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testDirectory = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(testDirectory, '../..')
const repositoryRoot = path.resolve(radiusRoot, '..')

test('Electron package aliases share one exact Sandbox version', () => {
  const packageJson = JSON.parse(readFileSync(path.join(radiusRoot, 'package.json'), 'utf8'))
  const forkVersion = packageJson.devDependencies['@sandbox-technologies/electron']

  assert.match(forkVersion, /^\d+\.\d+\.\d+-sandbox\.\d+\.\d+\.\d+$/)
  assert.equal(
    packageJson.devDependencies.electron,
    `npm:@sandbox-technologies/electron@${forkVersion}`,
  )
})

test('Electron downloads use package metadata instead of a repository mirror', () => {
  const npmrc = readFileSync(path.join(repositoryRoot, '.npmrc'), 'utf8')
  const makefile = readFileSync(path.join(repositoryRoot, 'Makefile'), 'utf8')
  const nativeRebuild = readFileSync(
    path.join(radiusRoot, 'scripts', 'rebuild-native-addons.cjs'),
    'utf8',
  )

  assert.doesNotMatch(npmrc, /^electron_mirror=/m)
  assert.doesNotMatch(makefile, /INSPECTOR_ELECTRON_MIRROR/)
  assert.doesNotMatch(makefile, /ELECTRON_MIRROR=.*install\.js/)
  assert.match(makefile, /ERROR: VERSION is required/)
  assert.match(nativeRebuild, /electronPackage\.releaseKitElectronMirror/)
  assert.match(nativeRebuild, /electronHeadersArtifactVersion[\s\S]*electronPackageVersion/)
  assert.match(nativeRebuild, /node-v\$\{electronHeadersArtifactVersion\}-headers\.tar\.gz/)
  assert.match(nativeRebuild, /--target=\$\{electronHeadersVersion\}/)
  assert.match(
    nativeRebuild,
    /await ensureNodeGypHeadersInstalled\(headersCacheDirectory\)[\s\S]*Promise\.all\(/,
  )
})
