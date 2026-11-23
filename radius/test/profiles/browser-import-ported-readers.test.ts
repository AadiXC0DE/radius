import assert from 'node:assert/strict'
import test from 'node:test'
import { createCipheriv } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { importChromiumBookmarksToProfile } from '../../src/main/features/profiles/import/chromium-bookmark-import'
import { prepareBrowserImportSource } from '../../src/main/features/profiles/import/browser-import-source-read'
import { decryptChromiumSessionRecord } from '../../src/main/features/profiles/import/chromium-session-unlock'

function temporary(t: test.TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), 'radius-ported-readers-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('Chrome local/account bookmark stores reach the native writer once without URL deduplication', async t => {
  const directory = temporary(t)
  for (const file of ['Bookmarks', 'AccountBookmarks']) writeFileSync(join(directory, file), JSON.stringify({ version: 1,
    roots: { bookmark_bar: { type: 'folder', id: '1', name: 'Toolbar', children: [
      { type: 'url', id: '2', name: file, url: 'https://same.test/' },
    ] } } }))
  const requests: Array<{ tree: unknown; parentId?: string }> = []
  let flushed = false
  const result = await importChromiumBookmarksToProfile(directory, {
    importBookmarks: async (tree: unknown, options: { parentId?: string }) => { requests.push({ tree, parentId: options.parentId }); return { success: true, counts: { bookmarks: 2, bookmarkUrls: 2 } } },
    flushProfileStores: async () => { flushed = true },
  })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].parentId, '1', 'toolbar contents must populate the real native toolbar root')
  const tree = requests[0].tree as Array<{ id: string; url: string }>
  assert.equal(tree.length, 2)
  assert.notEqual(tree[0].id, tree[1].id)
  assert.equal(tree[0].url, tree[1].url)
  assert.equal(result.count, 2)
  assert.equal(flushed, true)
  await assert.rejects(importChromiumBookmarksToProfile(directory, { importBookmarks: async () => ({ success: true }) }), /acknowledged/)
})

test('deselected tabs never trigger source reads, even when the path is inaccessible', () => {
  const input = { sourceBrowser: 'firefox' as const, sourceProfilePath: '/does-not-exist/private', importOptions: { tabs: false } }
  assert.equal(prepareBrowserImportSource(input), input)
})

function mozlz4(value: unknown): Buffer {
  const data = Buffer.from(JSON.stringify(value))
  const size = Buffer.alloc(4); size.writeUInt32LE(data.length)
  let remaining = data.length - 15
  const extra: number[] = []
  while (remaining >= 255) { extra.push(255); remaining -= 255 }
  extra.push(remaining)
  return Buffer.concat([Buffer.from('mozLz40\0'), size, Buffer.from([0xf0, ...extra]), data])
}

test('Firefox explicit-path import preserves navigation and excludes container tabs before planning', t => {
  const directory = temporary(t)
  writeFileSync(join(directory, 'sessionstore.jsonlz4'), mozlz4({ selectedWindow: 1, windows: [{ selected: 1, tabs: [
    { index: 2, entries: [{ url: 'https://before.test/' }, { url: 'https://current.test/' }], userContextId: 0 },
    { index: 1, entries: [{ url: 'https://container.test/' }], userContextId: 4 },
  ] }] }))
  const result = prepareBrowserImportSource({ sourceBrowser: 'firefox', sourceProfilePath: directory })
  assert.equal(result.pendingImportedTabsSnapshot?.tabs.length, 1)
  assert.equal(result.pendingImportedTabsSnapshot?.tabs[0].navigationHistory?.activeIndex, 1)
  assert.equal(result.pendingImportedTabsSnapshot?.tabs[0].url, 'https://current.test/')
  assert.ok(result.sourceWarnings?.some(warning => /isolated destination/.test(warning)))
})

test('Safari direct LastSession reaches startup without mixing an unrelated profile', t => {
  const directory = temporary(t)
  writeFileSync(join(directory, 'LastSession.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>SessionWindows</key><array><dict><key>SelectedTabIndex</key><integer>1</integer><key>TabStates</key><array><dict><key>TabURL</key><string>https://one.test/</string></dict><dict><key>TabURL</key><string>https://two.test/</string><key>TabIsPinned</key><true/></dict></array></dict></array></dict></plist>`)
  mkdirSync(join(directory, 'Profiles', 'Other'), { recursive: true })
  const result = prepareBrowserImportSource({ sourceBrowser: 'safari', sourceProfilePath: directory })
  assert.deepEqual(result.pendingImportedTabsSnapshot?.tabs.map(tab => tab.url), ['https://one.test/', 'https://two.test/'])
  assert.equal(result.pendingImportedTabsSnapshot?.activeTabIndex, 1)
  assert.equal(result.pendingImportedTabsSnapshot?.tabs[1].pinned, true)
})

test('v5 session record decryption requires a valid macOS v10 envelope and padding', () => {
  const key = Buffer.alloc(16, 7)
  const body = Buffer.from([255])
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
  const record = Buffer.concat([Buffer.from('v10'), cipher.update(body), cipher.final()])
  assert.deepEqual(decryptChromiumSessionRecord(record, key), body)
  assert.equal(decryptChromiumSessionRecord(Buffer.from('v20unknown'), key), null)
  assert.equal(decryptChromiumSessionRecord(record.subarray(0, -1), key), null)
})
