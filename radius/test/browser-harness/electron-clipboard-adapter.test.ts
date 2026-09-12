import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createElectronClipboardAdapter,
  type ClipboardCompatItem,
  type ElectronClipboardRuntime,
} from '../../src/main/lib/electron-clipboard-adapter.ts'

function fakeImage(bytes: Buffer) {
  return {
    isEmpty: () => bytes.length === 0,
    toPNG: () => bytes,
  }
}

test('adapts the Electron 43 synchronous clipboard to one async surface', async () => {
  let written: Record<string, unknown> | undefined
  const adapter = createElectronClipboardAdapter({
    clipboard: {
      readText: () => 'plain',
      writeText: () => undefined,
      read: () => '',
      readHTML: () => '<b>html</b>',
      readRTF: () => '{\\rtf1}',
      readImage: () => fakeImage(Buffer.from('png')),
      write: (data) => {
        written = data as Record<string, unknown>
      },
    },
    createNativeImageFromBuffer: fakeImage,
  })

  assert.equal(await adapter.readText(), 'plain')
  assert.deepEqual(await adapter.read(), [
    {
      presentationStyle: 'unspecified',
      entries: [
        { mimeType: 'text/plain', text: 'plain' },
        { mimeType: 'text/html', text: '<b>html</b>' },
        { mimeType: 'text/rtf', text: '{\\rtf1}' },
        { mimeType: 'image/png', base64: Buffer.from('png').toString('base64') },
      ],
    },
  ])

  await adapter.write([
    {
      entries: [
        { mimeType: 'text/plain', text: 'write plain' },
        { mimeType: 'text/html', text: '<i>write html</i>' },
        { mimeType: 'application/rtf', text: '{\\rtf1 write}' },
        { mimeType: 'image/png', base64: Buffer.from('write png').toString('base64') },
      ],
    },
  ])
  assert.equal(written?.text, 'write plain')
  assert.equal(written?.html, '<i>write html</i>')
  assert.equal(written?.rtf, '{\\rtf1 write}')
  assert.deepEqual((written?.image as ReturnType<typeof fakeImage>).toPNG(), Buffer.from('write png'))
})

test('adapts the Electron 44 ClipboardItem API without restoring legacy methods', async () => {
  class FakeClipboardItem {
    constructor(readonly payloads: Record<string, string | Blob>) {}
    get types(): string[] {
      return Object.keys(this.payloads)
    }
    async getType(type: string): Promise<Blob> {
      const value = this.payloads[type]
      return value instanceof Blob ? value : new Blob([value], { type })
    }
  }

  let items: FakeClipboardItem[] = [
    new FakeClipboardItem({
      'text/plain': 'modern plain',
      'text/html': '<b>modern html</b>',
      'image/png': new Blob([Buffer.from('modern png')], { type: 'image/png' }),
    }),
  ]
  const adapter = createElectronClipboardAdapter({
    clipboard: {
      readText: async () => 'modern plain',
      writeText: async () => undefined,
      read: async () => items,
      write: async (next) => {
        items = next as FakeClipboardItem[]
      },
    },
    ClipboardItem: FakeClipboardItem,
    createNativeImageFromBuffer: fakeImage,
  })

  assert.deepEqual(await adapter.read(), [
    {
      presentationStyle: 'unspecified',
      entries: [
        { mimeType: 'text/plain', text: 'modern plain' },
        { mimeType: 'text/html', text: '<b>modern html</b>' },
        { mimeType: 'image/png', base64: Buffer.from('modern png').toString('base64') },
      ],
    },
  ])

  const input: ClipboardCompatItem[] = [
    {
      entries: [
        { mimeType: 'text/plain', text: 'next plain' },
        { mimeType: 'application/rtf', text: '{\\rtf1 next}' },
      ],
    },
  ]
  await adapter.write(input)
  assert.equal(items.length, 1)
  assert.deepEqual(items[0].types, ['text/plain', 'text/rtf'])
  assert.equal(await (await items[0].getType('text/plain')).text(), 'next plain')
  assert.equal(await (await items[0].getType('text/rtf')).text(), '{\\rtf1 next}')
})

test('rejects clipboard formats outside the existing Radius contract', async () => {
  const runtime: ElectronClipboardRuntime = {
    clipboard: {
      readText: () => '',
      writeText: () => undefined,
      read: () => '',
      write: () => undefined,
    },
    createNativeImageFromBuffer: fakeImage,
  }
  const adapter = createElectronClipboardAdapter(runtime)
  await assert.rejects(
    adapter.write([{ entries: [{ mimeType: 'application/octet-stream', base64: 'AA==' }] }]),
    /does not support MIME type application\/octet-stream/,
  )
})
