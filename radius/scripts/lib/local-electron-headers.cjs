const { createHash } = require('node:crypto')
const { existsSync, readFileSync, realpathSync } = require('node:fs')
const path = require('node:path')

function localElectronHeaders(executable) {
  if (!executable) return null
  const execPath = realpathSync(executable)
  const out = path.resolve(path.dirname(execPath), '../../..')
  const receiptPath = path.join(out, 'build-receipt.json')
  if (!existsSync(receiptPath)) return null
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
  const expectedOut = path.join(realpathSync(receipt.worktreeRoot), 'src', 'out', receipt.build.build)
  if (realpathSync(receipt.binary.path) !== execPath || realpathSync(expectedOut) !== out) {
    throw new Error('[native] local Electron receipt does not identify the selected executable/output')
  }
  const match = /^v?(\d+\.\d+\.\d+)(?:-sandbox\..+)?$/.exec(receipt.binary.version)
  if (!match || !receipt.source?.fingerprint) {
    throw new Error('[native] local Electron receipt lacks version/source identity')
  }
  const tarball = path.join(out, 'gen', 'node_headers.tar.gz')
  if (!existsSync(tarball)) {
    throw new Error(`[native] build electron:node_headers in the selected lane: ${tarball}`)
  }
  return { version: match[1], tarball, execPath, sourceFingerprint: receipt.source.fingerprint }
}

function headerIdentity({ version, artifactVersion, distUrl, tarball, local, arch }) {
  return {
    version,
    artifactVersion,
    distUrl,
    tarballSha256: tarball
      ? createHash('sha256').update(readFileSync(tarball)).digest('hex')
      : null,
    local: local || null,
    arch,
    platform: process.platform,
  }
}

module.exports = { localElectronHeaders, headerIdentity }
