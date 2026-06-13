import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import test from 'node:test'

const solRoot = join(import.meta.dirname, '../..')
const resolverPath = join(solRoot, 'scripts/resolve-electron-exec-path.cjs')

test('Sol dev forces electron-vite to use the Sol Electron fork alias', async () => {
  const packageJson = JSON.parse(
    await readFile(join(solRoot, 'package.json'), 'utf8'),
  ) as { scripts?: Record<string, string> }
  const devScript = packageJson.scripts?.dev ?? ''
  const builderConfig = await readFile(join(solRoot, 'electron-builder.yml'), 'utf8')
  const makefile = await readFile(join(solRoot, '..', 'Makefile'), 'utf8')

  assert.match(
    devScript,
    /ELECTRON_EXEC_PATH="\$\(node \.\/scripts\/resolve-electron-exec-path\.cjs\)"/,
    'electron-vite should not resolve a root workspace electron peer',
  )
  assert.doesNotMatch(
    devScript,
    /unset [^;']*ELECTRON_EXEC_PATH/,
    'the dev script should not clear the Sol-local Electron executable override',
  )

  const resolved = execFileSync(
    process.execPath,
    [resolverPath],
    { cwd: solRoot, encoding: 'utf8' },
  )

  assert.match(
    resolved,
    /@sandbox-technologies[+/]electron/,
    'Sol-local electron alias should resolve to @sandbox-technologies/electron',
  )
  assert.match(
    makefile,
    /ELECTRON_OS_CRYPT_APP_NAME="Sol"/,
    'local Electron.app launches should pin the macOS OSCrypt Keychain identity to Sol before app.setName runs',
  )
  assert.match(
    builderConfig,
    /helperBundleId: com\.inspector\.solbrowser\.helper/,
    'packaged helpers should use stable Sol bundle identifiers for macOS trust decisions',
  )
  assert.match(
    builderConfig,
    /ELECTRON_OS_CRYPT_APP_NAME: "Sol"/,
    'packaged launches should pin Chromium OSCrypt to the Sol keychain identity',
  )
})

test('Sol dev can opt into a local Electron fork executable', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'sol-electron-exec-path-'))
  try {
    const fakeElectron = join(tempDir, 'Electron')
    writeFileSync(fakeElectron, '#!/bin/sh\n')
    chmodSync(fakeElectron, 0o755)

    const resolved = execFileSync(
      process.execPath,
      [resolverPath],
      {
        cwd: solRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          SOL_ELECTRON_EXEC_PATH: fakeElectron,
        },
      },
    )

    assert.equal(resolved, fakeElectron)
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
  }
})
