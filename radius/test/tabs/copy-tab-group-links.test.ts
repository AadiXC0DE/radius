import assert from 'node:assert/strict'
import test from 'node:test'

import { copyTabGroupLinks } from '../../src/renderer/features/tabs/lib/copy-tab-group-links.ts'

function groupState(
  tabIds: readonly number[],
  tabs: readonly { tabId: number; url?: string | null }[],
): Parameters<typeof copyTabGroupLinks>[1] {
  return {
    tabGroups: [{ id: 'group', tabIds }],
    tabById: new Map(tabs.map((tab) => [tab.tabId, tab])),
  }
}

function recordingClipboard() {
  const writes: string[] = []
  const errors: string[] = []
  return {
    writes,
    errors,
    async writeClipboardText(text: string) {
      writes.push(text)
      return true
    },
    async showJavaScriptDialog(request: { message?: string }) {
      errors.push(request.message ?? '')
      return { action: 'accept' as const }
    },
  }
}

test('uses the native clipboard bridge when the renderer document is not focused', async (context) => {
  const clipboard = recordingClipboard()
  const webWriteText = context.mock.fn(async () => {
    throw new DOMException('Document is not focused.', 'NotAllowedError')
  })
  const globals = {
    document: { hasFocus: () => false },
    navigator: { clipboard: { writeText: webWriteText } },
    window: { browserShell: clipboard },
  }
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    context.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }

  assert.equal(document.hasFocus(), false)
  await copyTabGroupLinks('group', groupState([2, 1], [
    { tabId: 1, url: 'https://example.com/first' },
    { tabId: 2, url: 'https://example.com/second' },
  ]))

  assert.deepEqual(clipboard.writes, ['https://example.com/second\nhttps://example.com/first'])
  assert.equal(webWriteText.mock.callCount(), 0)
})

test('copies only grouped URLs, one per line in group order', async () => {
  const clipboard = recordingClipboard()
  await copyTabGroupLinks('group', groupState([3, 1], [
    { tabId: 1, url: 'https://example.com/first?value=a%20b#section' },
    { tabId: 2, url: 'https://outside.example.com' },
    { tabId: 3, url: 'https://example.com/third' },
  ]), clipboard)

  assert.deepEqual(clipboard.writes, [
    'https://example.com/third\nhttps://example.com/first?value=a%20b#section',
  ])
})

test('keeps repeated URLs and non-HTTP tab links', async () => {
  const clipboard = recordingClipboard()
  await copyTabGroupLinks('group', groupState([1, 2, 3, 4], [
    { tabId: 1, url: 'https://example.com' },
    { tabId: 2, url: 'https://example.com' },
    { tabId: 3, url: 'file:///tmp/document.pdf' },
    { tabId: 4, url: 'radius://chat/conversation' },
  ]), clipboard)

  assert.deepEqual(clipboard.writes, [
    'https://example.com\nhttps://example.com\nfile:///tmp/document.pdf\nradius://chat/conversation',
  ])
})

test('skips missing tabs and blank URLs without adding blank lines', async () => {
  const clipboard = recordingClipboard()
  await copyTabGroupLinks('group', groupState([1, 2, 3, 4, 5, 6], [
    { tabId: 2, url: '' },
    { tabId: 3, url: '   ' },
    { tabId: 4, url: null },
    { tabId: 5 },
    { tabId: 6, url: 'https://example.com' },
  ]), clipboard)

  assert.deepEqual(clipboard.writes, ['https://example.com'])
})

test('leaves the clipboard unchanged when a group has no links', async () => {
  const clipboard = recordingClipboard()
  await copyTabGroupLinks('group', groupState([], [{ tabId: 1, url: 'https://outside.example.com' }]), clipboard)
  await copyTabGroupLinks('group', groupState([1, 2], [{ tabId: 1, url: '' }]), clipboard)

  assert.deepEqual(clipboard.writes, [])
  assert.deepEqual(clipboard.errors, [])
})

test('copies current membership, order and URLs after awaiting a menu selection', async () => {
  const clipboard = recordingClipboard()
  const stateRef = {
    current: groupState([1, 2, 3], [
      { tabId: 1, url: 'https://example.com/before-redirect' },
      { tabId: 2, url: 'https://example.com/moved-out' },
      { tabId: 3, url: 'https://example.com/closed' },
    ]),
  }
  const pendingCopy = Promise.resolve().then(() => copyTabGroupLinks('group', stateRef.current, clipboard))
  stateRef.current = groupState([4, 1, 3], [
    { tabId: 1, url: 'https://example.com/after-redirect' },
    { tabId: 2, url: 'https://example.com/moved-out' },
    { tabId: 4, url: 'https://example.com/new-member' },
  ])
  await pendingCopy

  assert.deepEqual(clipboard.writes, [
    'https://example.com/new-member\nhttps://example.com/after-redirect',
  ])
  assert.deepEqual(clipboard.errors, [])
})

test('does not copy old links when the group was removed while its menu was open', async () => {
  const clipboard = recordingClipboard()
  const stateRef = {
    current: groupState([1], [{ tabId: 1, url: 'https://example.com' }]),
  }
  const pendingCopy = Promise.resolve().then(() => copyTabGroupLinks('group', stateRef.current, clipboard))
  stateRef.current = { ...stateRef.current, tabGroups: [] }
  await pendingCopy

  assert.deepEqual(clipboard.writes, [])
  assert.deepEqual(clipboard.errors, [])
})

test('shows a native error instead of rejecting when the clipboard bridge rejects', async (context) => {
  context.mock.method(console, 'warn', () => undefined)
  const clipboard = recordingClipboard()
  clipboard.writeClipboardText = async () => { throw new Error('Clipboard unavailable') }

  await assert.doesNotReject(copyTabGroupLinks(
    'group', groupState([1], [{ tabId: 1, url: 'https://example.com' }]), clipboard,
  ))

  assert.deepEqual(clipboard.errors, ['Unable to copy group links to the clipboard. Please try again.'])
})

test('shows a native error when the clipboard bridge reports failure', async () => {
  const clipboard = recordingClipboard()
  clipboard.writeClipboardText = async () => false

  await copyTabGroupLinks('group', groupState([1], [{ tabId: 1, url: 'https://example.com' }]), clipboard)

  assert.deepEqual(clipboard.errors, ['Unable to copy group links to the clipboard. Please try again.'])
})

test('does not leak a rejection when clipboard writing and error reporting both fail', async (context) => {
  const warn = context.mock.method(console, 'warn', () => undefined)
  const clipboard = recordingClipboard()
  clipboard.writeClipboardText = async () => { throw new Error('Clipboard unavailable') }
  clipboard.showJavaScriptDialog = async () => { throw new Error('Window closed') }

  await assert.doesNotReject(copyTabGroupLinks(
    'group', groupState([1], [{ tabId: 1, url: 'https://example.com' }]), clipboard,
  ))
  assert.equal(warn.mock.callCount(), 2)
})
