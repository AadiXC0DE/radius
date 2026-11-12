import assert from 'node:assert/strict'
import test from 'node:test'
import { SpaceDownloadDirectories } from '../../src/main/features/settings/space-download-directories'

test('local overrides persist independently per Space and reset to inheritance', () => {
  let saved: unknown = null
  const host = { load: () => saved, save: (data: unknown) => { saved = data }, validateDirectory: () => {} }
  const store = new SpaceDownloadDirectories(host)
  store.set('work', '/tmp/work'); store.set('home', '/tmp/home')
  assert.equal(new SpaceDownloadDirectories(host).get('work'), '/tmp/work')
  store.set('work', null)
  assert.equal(new SpaceDownloadDirectories(host).get('work'), undefined)
  assert.equal(store.get('home'), '/tmp/home')
})
test('invalid folders, corrupt data and failed writes never publish new values', () => {
  let fail = false
  const store = new SpaceDownloadDirectories({ load: () => null,
    save() { if (fail) throw new Error('disk full') },
    validateDirectory(path) { if (path === '/missing') throw new Error('missing') },
  })
  store.set('work', '/tmp/work')
  assert.throws(() => store.set('work', 'relative'), /absolute/)
  assert.throws(() => store.set('work', '/missing'), /missing/)
  fail = true
  assert.throws(() => store.set('work', null), /disk full/)
  assert.equal(store.get('work'), '/tmp/work')
  assert.throws(() => new SpaceDownloadDirectories({ load: () => ({ version: 2 }), save() {}, validateDirectory() {} }), /not overwritten/)
})
