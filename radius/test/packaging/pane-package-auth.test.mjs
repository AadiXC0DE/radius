import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

for (const source of ['RADIUS_PACKAGED_SMOKE_AUTH_STORE', 'RADIUS_PANE_RESTORE_FROM']) {
test(`packaged pane harness rejects mock keychain before copying ${source}`, () => {
  const root = mkdtempSync(join(tmpdir(), 'radius-pane-auth-'))
  try {
    const app = join(root, 'Radius.app'), output = join(root, 'run')
    mkdirSync(join(app, 'Contents/Resources'), {recursive:true})
    writeFileSync(join(app, 'Contents/Resources/app.asar'), 'fixture')
    // Run outside the checkout so installed ws cannot hide CI's missing-deps case.
    const scripts = join(root, 'scripts')
    mkdirSync(scripts)
    for (const file of ['pane-drag-runtime-smoke.mjs', 'pane-singleton-runtime-checks.mjs', 'pane-singleton-companion-checks.mjs']) {
      cpSync(resolve(import.meta.dirname, '../../scripts', file), join(scripts, file))
    }
    const result = spawnSync(process.execPath, [join(scripts, 'pane-drag-runtime-smoke.mjs')], {
      encoding: 'utf8', env: { ...process.env, RADIUS_PANE_PACKAGED_APP: app,
        RADIUS_PANE_RUN_DIR: output, RADIUS_PACKAGED_SMOKE_AUTH_STORE: '', RADIUS_PANE_RESTORE_FROM: '',
        [source]: join(root, 'never-read-session'),
        RADIUS_PACKAGED_SMOKE_MOCK_KEYCHAIN: '1' },
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /authorized encrypted login store must not be opened with a mock keychain/)
    assert.equal(existsSync(output), false, 'must reject before creating or copying a profile')
  } finally { rmSync(root, {recursive:true,force:true}) }
})
}
