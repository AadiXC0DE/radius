import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createSentryBuildEnvironment } from '../../build/sentry-build-trust.mjs'

const trustDirectory = fileURLToPath(new URL('../../build/sentry-trust/', import.meta.url))
const require = createRequire(import.meta.url)

function viteInstalled() {
  try {
    require.resolve('vite')
    return true
  } catch {
    return false
  }
}

test('Sentry build trust provides a pinned CA file, empty directory, and verification policy', () => {
  const input = { SENTRY_AUTH_TOKEN: 'dummy-token', SENTRY_ORG: 'fixture-org', PATH: '/usr/bin' }
  const env = createSentryBuildEnvironment(input)
  assert.equal(input.SSL_CERT_FILE, undefined)
  assert.equal(env.SENTRY_AUTH_TOKEN, 'dummy-token')
  assert.equal(env.SENTRY_ORG, 'fixture-org')
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(createHash('sha256').update(readFileSync(env.SSL_CERT_FILE)).digest('hex'),
    '796f1389bfea13c0ed78f663b765baaff54a508e5483786bd6ece73c5e3e3cbe')
  assert.equal(env.CURL_CA_BUNDLE, env.SSL_CERT_FILE)
  assert.deepEqual(readdirSync(env.SSL_CERT_DIR), ['.gitkeep'])
  assert.equal(readFileSync(env.SENTRY_PROPERTIES, 'utf8'), 'http.verify_ssl=true\n')
  assert.deepEqual(createSentryBuildEnvironment(env), env)
})

test('Sentry build trust rejects custom files, directories, and configuration before launch', () => {
  for (const name of ['SSL_CERT_FILE', 'SSL_CERT_DIR', 'CURL_CA_BUNDLE', 'SENTRY_PROPERTIES', 'OPENSSL_CONF', 'OPENSSL_CONF_INCLUDE']) {
    assert.throws(() => createSentryBuildEnvironment({ [name]: '/unreviewed-build-trust' }),
      new RegExp(`cannot safely preserve ${name}`))
  }
})

test('Sentry build trust accepts a relocated copy only when its CA bytes match', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-sentry-trust-'))
  try {
    const copy = path.join(root, 'custom.pem')
    cpSync(path.join(trustDirectory, 'cacert-2026-10-20.pem'), copy)
    assert.equal(createSentryBuildEnvironment({ SSL_CERT_FILE: copy }).SSL_CERT_FILE,
      path.join(trustDirectory, 'cacert-2026-10-20.pem'))
    writeFileSync(copy, '\n', { flag: 'a' })
    assert.throws(() => createSentryBuildEnvironment({ SSL_CERT_FILE: copy }), /cannot safely preserve SSL_CERT_FILE/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Sentry build trust fails closed for damaged bundle, unsafe properties, or fallback anchors', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-sentry-trust-'))
  try {
    for (const [file, contents, expected] of [
      ['cacert-2026-10-20.pem', 'damaged', /SHA-256 verification/],
      ['verification.properties', 'http.verify_ssl=false\n', /verification properties are invalid/],
      ['openssl.cnf', 'openssl_conf=unsafe\n', /OpenSSL configuration is invalid/],
      ['empty-certs/01234567.0', 'unreviewed certificate', /no additional trust anchors/],
    ]) {
      const copy = path.join(root, String(Math.random()))
      cpSync(trustDirectory, copy, { recursive: true })
      writeFileSync(path.join(copy, file), contents)
      assert.throws(() => createSentryBuildEnvironment({}, { trustDirectory: copy }), expected)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Sentry trust assets resolve after Vite bundles its configuration', {
  skip: viteInstalled() ? false : 'requires an installed workspace for Vite config loading',
}, async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-sentry-vite-trust-'))
  const names = ['SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'SSL_CERT_DIR', 'SENTRY_PROPERTIES', 'OPENSSL_CONF', 'OPENSSL_CONF_INCLUDE']
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  for (const name of names) delete process.env[name]
  try {
    const helper = pathToFileURL(path.join(trustDirectory, '..', 'sentry-build-trust.mjs')).href
    const configPath = path.join(root, 'vite.config.mjs')
    writeFileSync(configPath, `import { initializeSentryBuildTrust } from ${JSON.stringify(helper)};\ninitializeSentryBuildTrust();\nexport default {};\n`)
    const { loadConfigFromFile } = await import('vite')
    assert.ok(await loadConfigFromFile({ command: 'build', mode: 'test' }, configPath, root, 'silent'))
    assert.equal(process.env.SSL_CERT_FILE, path.join(trustDirectory, 'cacert-2026-10-20.pem'))
    assert.equal(readFileSync(process.env.SENTRY_PROPERTIES, 'utf8'), 'http.verify_ssl=true\n')
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true })
  }
})
