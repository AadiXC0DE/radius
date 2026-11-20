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
  for (const requiredPath of ['dist/radius', 'dist/protocol.js', 'dist/machines.js', 'src/protocol.ts', 'types/machines.d.ts', 'README.md', 'LICENSE']) {
    if (!packedPaths.has(requiredPath)) throw new Error(`packed CLI is missing ${requiredPath}`)
  }
  // Every entry in the export map must be in the package, and a type entry must not
  // reach for files that are not: a consumer's compiler would fail on the import.
  for (const [subpath, entry] of Object.entries(manifest.exports ?? {})) {
    for (const [condition, target] of Object.entries(entry)) {
      const packedPath = String(target).replace(/^\.\//u, '')
      if (!packedPaths.has(packedPath)) throw new Error(`export ${subpath} (${condition}) points at ${packedPath}, which is not packed`)
      if (condition !== 'types') continue
      const source = readFileSync(path.join(packageRoot, packedPath), 'utf8')
      for (const match of source.matchAll(/from\s+['"](\.[^'"]+)['"]/gu)) {
        const base = path.posix.join(path.posix.dirname(packedPath), match[1]).replace(/\.js$/u, '')
        const resolved = [`${base}.ts`, `${base}.d.ts`, `${base}/index.d.ts`].some((candidate) => packedPaths.has(candidate))
        if (!resolved) throw new Error(`types for ${subpath} import ${match[1]}, which is not packed`)
      }
    }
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
