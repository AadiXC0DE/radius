import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'

const defaultTrustDirectory = fileURLToPath(new URL('./sentry-trust/', import.meta.url))
const bundleName = 'cacert-2026-10-20.pem'
const bundleSha256 = '796f1389bfea13c0ed78f663b765baaff54a508e5483786bd6ece73c5e3e3cbe'
const verificationProperties = 'http.verify_ssl=true\n'
const opensslConfiguration = '# Radius Sentry builds use the explicitly pinned CA file and empty CA directory.\n'

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function incompatibleOverride(name) {
  throw new Error(`Radius Sentry build trust cannot safely preserve ${name}. Remove this custom trust/configuration override for the build; use SENTRY_* authentication, URL, organization, and project variables. Custom CAs require a reviewed trust-bundle change.`)
}

function matchesOverride(check) {
  try {
    return check()
  } catch {
    return false
  }
}

/**
 * Sentry CLI's OpenSSL probe otherwise restores stale system CA files/directories.
 * Properties load after .sentryclirc, so this also prevents verify_ssl=false there.
 * This affects build tooling only; no machine trust store is changed.
 */
export function createSentryBuildEnvironment(env = process.env, { trustDirectory = defaultTrustDirectory } = {}) {
  const caFile = path.resolve(trustDirectory, bundleName)
  const caDirectory = path.resolve(trustDirectory, 'empty-certs')
  const propertiesFile = path.resolve(trustDirectory, 'verification.properties')
  const opensslFile = path.resolve(trustDirectory, 'openssl.cnf')

  if (digest(caFile) !== bundleSha256) throw new Error('Radius Sentry CA bundle failed SHA-256 verification.')
  if (readFileSync(propertiesFile, 'utf8') !== verificationProperties) throw new Error('Radius Sentry TLS verification properties are invalid.')
  if (readFileSync(opensslFile, 'utf8') !== opensslConfiguration) throw new Error('Radius Sentry OpenSSL configuration is invalid.')
  const entries = readdirSync(caDirectory)
  if (entries.some((entry) => entry !== '.gitkeep') ||
      entries.some((entry) => !lstatSync(path.join(caDirectory, entry)).isFile() || lstatSync(path.join(caDirectory, entry)).size !== 0)) {
    throw new Error('Radius Sentry CA directory must contain no additional trust anchors.')
  }

  for (const name of ['SSL_CERT_FILE', 'CURL_CA_BUNDLE']) {
    if (env[name] && !matchesOverride(() => digest(env[name]) === bundleSha256)) incompatibleOverride(name)
  }
  for (const [name, expectedPath] of Object.entries({
    SSL_CERT_DIR: caDirectory,
    SENTRY_PROPERTIES: propertiesFile,
    OPENSSL_CONF: opensslFile,
  })) {
    if (env[name] && !matchesOverride(() => realpathSync(env[name]) === realpathSync(expectedPath))) incompatibleOverride(name)
  }
  if (env.OPENSSL_CONF_INCLUDE) incompatibleOverride('OPENSSL_CONF_INCLUDE')

  return {
    ...env,
    SSL_CERT_FILE: caFile,
    CURL_CA_BUNDLE: caFile,
    SSL_CERT_DIR: caDirectory,
    SENTRY_PROPERTIES: propertiesFile,
    OPENSSL_CONF: opensslFile,
  }
}

export function initializeSentryBuildTrust() {
  // The supported Vite plugin inherits process.env when it launches Sentry CLI;
  // it does not expose a per-child environment option. Keep this for the build's
  // lifetime rather than temporarily mutating environment around async hooks.
  Object.assign(process.env, createSentryBuildEnvironment())
}
