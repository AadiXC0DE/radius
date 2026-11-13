import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate as nextTurn } from 'node:timers/promises'
import test from 'node:test'
import { presentInitialNavigationDownload } from '../../src/main/features/downloads/download-navigation'

const downloadURL = 'https://example.com/download.dmg'
function page(url = '', entries: { url: string }[] = []) {
  return Object.assign(new EventEmitter(), {
    url, entries, destroyed: false, loads: [] as string[],
    isDestroyed() { return this.destroyed },
    getURL() { return this.url },
    navigationHistory: { getAllEntries: () => entries },
    async loadURL(url: string) { this.loads.push(url) },
  })
}
function start(contents: ReturnType<typeof page>) {
  presentInitialNavigationDownload(contents as unknown as Parameters<typeof presentInitialNavigationDownload>[0], [downloadURL])
}

test('a download in a fresh tab opens Downloads after the download handoff', async () => {
  for (const url of ['', 'about:blank', downloadURL]) {
    const contents = page(url)
    start(contents)
    assert.deepEqual(contents.loads, [])
    await nextTurn()
    assert.deepEqual(contents.loads, ['chrome://downloads'])
    assert.equal(contents.listenerCount('did-start-navigation'), 0)
  }
})

test('downloads never replace a committed document, including a page with no back history', async () => {
  for (const url of ['https://example.com/', 'radius://chat/', 'about:blank']) {
    const contents = page(url, [{ url: 'https://example.com/' }])
    start(contents)
    await nextTurn()
    assert.deepEqual(contents.loads, [])
  }
})

test('a newer navigation, committed document, or closed tab wins over download presentation', async () => {
  for (const change of ['navigation', 'commit', 'close', 'url']) {
    const contents = page()
    start(contents)
    if (change === 'navigation') contents.emit('did-start-navigation', {}, 'https://example.com/new', false, true)
    if (change === 'commit') contents.entries.push({ url: 'https://example.com/new' })
    if (change === 'close') contents.destroyed = true
    if (change === 'url') contents.url = 'https://example.com/new'
    await nextTurn()
    assert.deepEqual(contents.loads, [])
    assert.equal(contents.listenerCount('did-start-navigation'), 0)
  }
})
