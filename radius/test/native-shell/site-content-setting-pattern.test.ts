import assert from 'node:assert/strict'
import test from 'node:test'
import { siteContentSettingPattern } from '../../src/shared/site-menu/content-setting-pattern.ts'

test('site content settings preserve domain scope without invalid IP wildcards', () => {
  assert.equal(siteContentSettingPattern('https://video.example.com/watch'), '[*.]video.example.com')
  assert.equal(siteContentSettingPattern('http://localhost:3000'), '[*.]localhost')
  assert.equal(siteContentSettingPattern('http://127.0.0.1:3000'), '127.0.0.1')
  assert.equal(siteContentSettingPattern('http://[::1]:3000'), '[::1]')
  assert.equal(siteContentSettingPattern('http://2130706433'), '127.0.0.1')
  assert.equal(siteContentSettingPattern('radius://chat'), null)
  assert.equal(siteContentSettingPattern('file:///tmp/page'), null)
  assert.equal(siteContentSettingPattern('not a URL'), null)
})
