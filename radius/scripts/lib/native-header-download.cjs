/* global fetch, AbortSignal */
const { createWriteStream } = require('node:fs')
const { mkdtemp, readFile, rename, rm } = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { join } = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { setTimeout: delay } = require('node:timers/promises')

const transientCodes = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE',
  'ENETUNREACH', 'EHOSTUNREACH', 'ERR_STREAM_PREMATURE_CLOSE',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
])

function retryable(error) {
  if ([408, 429, 500, 502, 503, 504].includes(error.status)) return true
  for (let cause = error; cause; cause = cause.cause) {
    if (cause.name === 'TimeoutError' || transientCodes.has(cause.code)) return true
  }
  return false
}

// Bound the entire response (including redirects and body), not just connection
// establishment. Retry only transport/server failures, never bad checksums or
// local filesystem errors. Options allow deterministic loopback-server tests.
async function download(url, consume, {
  attempts = 3, timeoutMs = 120_000, delayMs = 1000,
  onRetry = message => console.warn(message),
} = {}) {
  const parsed = new URL(url)
  const label = `${parsed.origin}${parsed.pathname}` // Never log signed query strings.
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (response.status !== 200) {
        await response.body?.cancel()
        throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
      }
      return await consume(response)
    } catch (error) {
      if (!retryable(error) || attempt === attempts) {
        throw new Error(`[native] GET ${label} failed after ${attempt} attempt(s): ${error.message}`, { cause: error })
      }
      const waitMs = delayMs * 2 ** (attempt - 1)
      const reason = error.cause?.code || error.code || error.message
      onRetry(`[native] GET ${label}: ${reason} (attempt ${attempt}/${attempts}); retrying in ${waitMs}ms`)
      await delay(waitMs)
    }
  }
}

function downloadText(url, options) {
  return download(url, response => response.text(), options)
}

function downloadFile(url, destination, { expectedSha256, ...options } = {}) {
  return download(url, async response => {
    // A unique sibling directory prevents overlapping invocations from sharing
    // partial files. Keep any existing cache entry until the new file is valid.
    let directory
    try {
      directory = await mkdtemp(`${destination}.tmp-`)
      const temporary = join(directory, 'download')
      await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary, { flags: 'wx' }))
      if (expectedSha256) {
        const actual = createHash('sha256').update(await readFile(temporary)).digest('hex')
        if (actual !== expectedSha256) throw new Error(`SHA-256 mismatch: expected ${expectedSha256}, got ${actual}`)
      }
      await rename(temporary, destination)
    } finally {
      // pipeline settles only after its streams close, so cleanup cannot race
      // an aborted response still writing to the temporary file.
      // fromWeb may own a locked stream even if the socket failed before the
      // first read; pipeline already destroyed it. Cancel only unowned bodies.
      if (response.body && !response.body.locked) await response.body.cancel().catch(() => {})
      if (directory) await rm(directory, { recursive: true, force: true })
    }
  }, options)
}

module.exports = { downloadText, downloadFile }
