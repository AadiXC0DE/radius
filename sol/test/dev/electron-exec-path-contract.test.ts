import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

const solRoot = join(import.meta.dirname, '../..')

test('Sol dev forces electron-vite to use the Sol Electron fork alias', async () => {
  const packageJson = JSON.parse(
    await readFile(join(solRoot, 'package.json'), 'utf8'),
  ) as { scripts?: Record<string, string> }
  const devScript = packageJson.scripts?.dev ?? ''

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
    [join(solRoot, 'scripts/resolve-electron-exec-path.cjs')],
    { cwd: solRoot, encoding: 'utf8' },
  )

  assert.match(
    resolved,
    /@sandbox-technologies[+/]electron/,
    'Sol-local electron alias should resolve to @sandbox-technologies/electron',
  )
})
