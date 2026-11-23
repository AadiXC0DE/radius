import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { URL } from 'node:url'
import { readExpectedElectronVersion, assertElectronRuntimeVersion } from '../lib/electron-runtime-version.mjs'

async function fixture(t, version, alias = `npm:@sandbox-technologies/electron@${version}`) {
  const root = await mkdtemp(join(tmpdir(), 'radius-electron-pin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'package.json'), JSON.stringify({ devDependencies: {
    '@sandbox-technologies/electron': version, electron: alias,
  } }))
  return root
}

for (const version of ['44.2.0-sandbox.2.0.41', '44.2.0-sandbox.2.0.42']) {
  test(`reads and enforces exact tested release ${version}`, async t => {
    const root = await fixture(t, version)
    const expected = await readExpectedElectronVersion(root)
    assert.equal(expected, version)
    assert.doesNotThrow(() => assertElectronRuntimeVersion(version, expected))
    const other = version.endsWith('.42') ? '44.2.0-sandbox.2.0.41' : '44.2.0-sandbox.2.0.42'
    assert.throws(() => assertElectronRuntimeVersion(other, expected), /Runtime must match/)
    assert.throws(() => assertElectronRuntimeVersion(undefined, expected), /Runtime must match/)
  })
}

test('rejects mismatched alias rather than trusting the direct dependency', async t => {
  const root = await fixture(t, '44.2.0-sandbox.2.0.42', 'npm:@sandbox-technologies/electron@44.2.0-sandbox.2.0.41')
  await assert.rejects(readExpectedElectronVersion(root), /must pin the same release/)
})

for (const version of [undefined, null, '^44.2.0-sandbox.2.0.42', '44.2.0', 'latest', '44.2.0-sandbox.2.0.42-extra']) {
  test(`rejects absent or non-exact fork pin ${String(version)}`, async t => {
    const root = await fixture(t, version)
    await assert.rejects(readExpectedElectronVersion(root), /must pin the Electron fork|must be an exact sandbox release/)
  })
}

test('rejects a missing npm alias', async t => {
  const root = await fixture(t, '44.2.0-sandbox.2.0.42', null)
  await assert.rejects(readExpectedElectronVersion(root), /must pin the same release/)
})

test('uses the supplied build root instead of the helper checkout', async t => {
  const before = await fixture(t, '44.2.0-sandbox.2.0.41')
  const after = await fixture(t, '44.2.0-sandbox.2.0.42')
  assert.equal(await readExpectedElectronVersion(before), '44.2.0-sandbox.2.0.41')
  assert.equal(await readExpectedElectronVersion(after), '44.2.0-sandbox.2.0.42')
})

test('the full-session harness honors its external Radius root and validates that manifest', async t => {
  const root = await fixture(t, '44.2.0-sandbox.2.0.41')
  const moduleUrl = new URL('./fixtures/space-session-full-radius-harness.mjs', import.meta.url).href
  const run = () => spawnSync(process.execPath, ['--input-type=module', '-e',
    `const harness = await import(${JSON.stringify(moduleUrl)}); console.log(harness.radiusRoot)`], {
    encoding: 'utf8', timeout: 10_000,
    env: { PATH: process.env.PATH, RADIUS_FULL_SESSION_ROOT: root },
  })
  const valid = run()
  assert.equal(valid.status, 0, valid.stderr)
  assert.equal(valid.stdout.trim(), root)
  await writeFile(join(root, 'package.json'), JSON.stringify({ devDependencies: {
    '@sandbox-technologies/electron': '44.2.0-sandbox.2.0.41',
    electron: 'npm:@sandbox-technologies/electron@44.2.0-sandbox.2.0.42',
  } }))
  const invalid = run()
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stderr, /must pin the same release/)
})

test('quit-close process validates the selected frozen build before launching', async t => {
  const root = await fixture(t, '44.2.0-sandbox.2.0.41')
  const moduleUrl = new URL('./last-surface-close-radius-e2e.test.mjs', import.meta.url).href
  const run = () => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    const { RadiusProcess } = await import(${JSON.stringify(moduleUrl)});
    const app = new RadiusProcess({ appRoot: ${JSON.stringify(root)} });
    assert.equal(app.appRoot, ${JSON.stringify(root)});
    assert.equal(await app.expectedRuntimeVersion(), '44.2.0-sandbox.2.0.41');
    assert.equal(app.child, undefined);
  `], { encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH } })
  const valid = run()
  assert.equal(valid.status, 0, valid.stderr)
  await writeFile(join(root, 'package.json'), JSON.stringify({ devDependencies: {
    '@sandbox-technologies/electron': '44.2.0-sandbox.2.0.41',
    electron: 'npm:@sandbox-technologies/electron@44.2.0-sandbox.2.0.42',
  } }))
  const invalid = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    const { RadiusProcess } = await import(${JSON.stringify(moduleUrl)});
    const app = new RadiusProcess({ appRoot: ${JSON.stringify(root)} });
    await assert.rejects(app.start(), /must pin the same release/);
    assert.equal(app.child, undefined);
    assert.equal(app.ports, undefined);
  `], { encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH } })
  assert.equal(invalid.status, 0, invalid.stderr)
})
