#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
const temporaryRoot = mkdtempSync(path.join(tmpdir(), 'radius-cli-pack-'))

try {
  execFileSync(process.execPath, [path.join(packageRoot, 'scripts', 'build.mjs')], {
    cwd: packageRoot,
    stdio: 'inherit',
  })
  const packed = JSON.parse(execFileSync('npm', [
    'pack',
    '--ignore-scripts',
    '--json',
    '--pack-destination',
    temporaryRoot,
  ], { cwd: packageRoot, encoding: 'utf8' }))
  const tarball = path.join(temporaryRoot, packed[0].filename)
  const packedPaths = new Set(packed[0].files.map((entry) => entry.path))
  for (const requiredPath of ['dist/radius', 'dist/protocol.js', 'src/protocol.ts', 'README.md', 'LICENSE']) {
    if (!packedPaths.has(requiredPath)) throw new Error(`packed CLI is missing ${requiredPath}`)
  }
  const prefix = path.join(temporaryRoot, 'prefix')
  if (process.platform !== 'darwin') {
    const unsupported = spawnSync('npm', ['install', '--global', '--ignore-scripts', '--prefix', prefix, tarball], {
      cwd: temporaryRoot,
      encoding: 'utf8',
    })
    if (unsupported.status === 0 || !/EBADPLATFORM/u.test(unsupported.stderr)) {
      throw new Error(`non-macOS install did not reject the package as unsupported:\n${unsupported.stderr}`)
    }
    console.log(`Verified packed ${manifest.name}@${manifest.version} rejects non-macOS installation`)
  } else {
    execFileSync('npm', ['install', '--global', '--ignore-scripts', '--prefix', prefix, tarball], {
      cwd: temporaryRoot,
      stdio: 'inherit',
    })
    const output = execFileSync(path.join(prefix, 'bin', 'radius'), ['--version'], {
      encoding: 'utf8',
    }).trim()
    if (output !== manifest.version) {
      throw new Error(`packed CLI reported ${output}, expected ${manifest.version}`)
    }
    console.log(`Verified packed ${manifest.name}@${manifest.version}`)
  }
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true })
}
