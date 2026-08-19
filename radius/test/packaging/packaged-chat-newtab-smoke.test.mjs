import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testDirectory = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(testDirectory, '../..')
const source = readFileSync(
  path.join(radiusRoot, 'scripts', 'verify-packaged-chat-newtab.mjs'),
  'utf8',
)

test('packaged chat smoke exercises warm and cold launches without dev scheme injection', () => {
  assert.match(source, /for \(const disableWarm of \[false, true\]\)/)
  assert.match(source, /delete env\.ELECTRON_EARLY_REGISTER_SCHEMES/)
  assert.match(source, /RADIUS_DISABLE_WARM_NEWTAB_SURFACE/)
  assert.doesNotMatch(source, /RADIUS_AUTH_BYPASS: '1'/)
  assert.match(source, /RADIUS_PACKAGED_SMOKE_AUTH_STORE/)
  assert.match(source, /RADIUS_PACKAGED_SMOKE_OS_CRYPT_APP_NAME/)
})

test('packaged chat smoke requires real renderer execution, legacy alias coverage, and bounded hidden CPU', () => {
  assert.match(source, /page\?\.origin !== 'null'/)
  assert.match(source, /page\?\.appMounted/)
  assert.match(source, /page\?\.composerVisible/)
  assert.match(source, /page\?\.scriptSources\?\.some/)
  assert.match(source, /page\?\.styleSources\?\.some/)
  assert.match(source, /mountDirectUrlExpression/)
  assert.match(source, /const verifyLegacyAlias = !cliArgs\.includes\('--skip-legacy-alias'\)/)
  assert.match(source, /chrome-extension:\/\/\$\{RADIUS_CORE_EXTENSION_ID\}\/pages\/chat\/index\.html/)
  assert.match(source, /SUSTAINED_RENDERER_CPU_LIMIT = 80/)
  assert.match(source, /--type=renderer/)
})
