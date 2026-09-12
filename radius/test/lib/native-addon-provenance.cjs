const assert = require('node:assert/strict')

function validateAddonProvenance(stamp, { version, arch, sourceFingerprint, published }) {
  assert.equal(stamp.electronHeadersVersion, version.split('-sandbox.')[0], 'headers triplet')
  assert.equal(stamp.headersIdentity.arch, arch, 'headers architecture')
  if (published) {
    assert.equal(published.kind, 'published')
    assert.equal(published.version, version, 'published runtime version')
    assert.match(published.headersSha256 || '', /^[a-f0-9]{64}$/)
    assert.equal(stamp.headersIdentity.local, null, 'published checks cannot use local headers')
    assert.equal(stamp.headersIdentity.artifactVersion, published.version, 'published headers version')
    assert.equal(stamp.headersIdentity.tarballSha256, published.headersSha256, 'published headers checksum')
  } else {
    assert.ok(sourceFingerprint, 'provide the exact local source fingerprint')
    assert.equal(stamp.headersIdentity.local?.sourceFingerprint, sourceFingerprint, 'exact fork source')
  }
}

module.exports = { validateAddonProvenance }
