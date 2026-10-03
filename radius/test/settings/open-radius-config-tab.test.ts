import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

import { getRadiusConfig, openRadiusConfigInTab } from '../../src/main/features/settings/radius-config.ts'

test('Open config uses the configured Radius home and the in-app file-tab route', async t => {
  const home = mkdtempSync(join(tmpdir(), 'radius config #'))
  const previous = process.env.RADIUS_HOME
  process.env.RADIUS_HOME = home
  t.after(() => {
    if (previous === undefined) delete process.env.RADIUS_HOME
    else process.env.RADIUS_HOME = previous
    rmSync(home, { recursive: true, force: true })
  })
  const path = join(home, 'config.toml')
  const opened: string[] = []
  await openRadiusConfigInTab(url => { opened.push(url) })
  assert.deepEqual(opened, [pathToFileURL(path).href])
  assert.ok(readFileSync(path, 'utf8').includes('version = 1'), 'The initial configuration exists before opening')
  const malformed = '# Preserve this so the user can repair it\n[actions\n'
  writeFileSync(path, malformed)
  await openRadiusConfigInTab(url => { opened.push(url) })
  assert.deepEqual(opened, [pathToFileURL(path).href, pathToFileURL(path).href])
  assert.equal(readFileSync(path, 'utf8'), malformed)
  assert.ok(getRadiusConfig().diagnostic)
  await assert.rejects(openRadiusConfigInTab(async () => { throw new Error('Tab creation failed') }), /Tab creation failed/)
})

test('the config command routes a new active tab to the invoking window, not the OS editor', () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const handler = source.slice(source.indexOf("'app.open-config':"), source.indexOf("'tabs.new':", source.indexOf("'app.open-config':")))
  assert.match(handler, /focusedBrowserShellWindowForShortcut\(options\)/)
  assert.match(handler, /openRadiusConfigInTab\(url => sendOpenUrlInTab\(window, \{ url, active: true \}\)\)/)
  assert.doesNotMatch(handler, /shell\.openPath|openExternal/)
})
