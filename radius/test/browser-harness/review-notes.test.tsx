import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { JSDOM } from 'jsdom'
import { ReviewNotes, ReviewNotesRefresh } from '../../../tools/agent-harness/braintrust-custom-views/review-notes.tsx'

async function setup() {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://review.test' })
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  // React's input event support is detected when react-dom is first loaded.
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const textarea = () => container.querySelector('textarea')!
  return {
    dom, container, root, textarea,
    status: () => container.querySelector('[data-notes-status]')?.textContent ?? '',
    edit: async (text: string) => React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea(), text)
      textarea().dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }),
    blur: async () => React.act(async () => { textarea().dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })) }),
    close: async () => { await React.act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous) },
  }
}

test('notes autosave after typing stops, without selecting a verdict, and can be cleared', async () => {
  const ui = await setup()
  const writes: string[] = []
  const save = async (text: string) => { writes.push(text) }
  try {
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="debounce" initialValue="Existing note" save={save} />))
    assert.equal(ui.textarea().value, 'Existing note')
    await ui.edit('First edit')
    await ui.edit('Latest edit')
    assert.equal(writes.length, 0)
    assert.match(ui.status(), /unsaved/)
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 550)) })
    assert.deepEqual(writes, ['Latest edit'])
    assert.equal(ui.status(), 'Notes saved.')
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="debounce" initialValue="Stale server text" save={save} />))
    assert.equal(ui.textarea().value, 'Latest edit')
    await ui.edit('')
    await ui.blur()
    assert.deepEqual(writes, ['Latest edit', ''])
    assert.equal(ui.status(), 'Notes saved.')
  } finally { await ui.close() }
})

test('slow writes serialize newer edits and saved status waits for the newest acknowledgment', async () => {
  const ui = await setup()
  const writes: string[] = [], pending: Array<() => void> = []
  const save = (text: string) => { writes.push(text); return new Promise<void>(resolve => pending.push(resolve)) }
  try {
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="ordered" initialValue="" save={save} />))
    await ui.edit('First')
    await ui.blur()
    assert.equal(ui.status(), 'Saving notes…')
    await ui.edit('Newest')
    await ui.blur()
    assert.deepEqual(writes, ['First'], 'do not send writes that could finish out of order')
    await React.act(async () => pending[0]())
    assert.deepEqual(writes, ['First', 'Newest'])
    assert.equal(ui.status(), 'Saving notes…')
    assert.equal(ui.textarea().value, 'Newest')
    await React.act(async () => pending[1]())
    assert.equal(ui.status(), 'Notes saved.')
  } finally { await ui.close() }
})

test('switching tasks flushes the old task and revisiting keeps its draft and single writer', async () => {
  const ui = await setup()
  const writes: Array<{ task: string; text: string }> = [], pending: Array<() => void> = []
  const save = (task: string) => (text: string) => { writes.push({ task, text }); return new Promise<void>(resolve => pending.push(resolve)) }
  try {
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="switch-a" initialValue="" save={save('a')} />))
    await ui.edit('Task A note')
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="switch-b" initialValue="Task B note" save={save('b')} />))
    assert.deepEqual(writes, [{ task: 'a', text: 'Task A note' }])
    assert.equal(ui.textarea().value, 'Task B note')
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="switch-a" initialValue="Old A note" save={save('a')} />))
    assert.equal(ui.textarea().value, 'Task A note')
    await ui.edit('Updated A note')
    await ui.blur()
    assert.equal(writes.length, 1)
    await React.act(async () => pending[0]())
    assert.deepEqual(writes[1], { task: 'a', text: 'Updated A note' })
    await React.act(async () => pending[1]())
    assert.equal(ui.status(), 'Notes saved.')
  } finally { await ui.close() }
})

test('failed notes stay recoverable and retry does not claim an unacknowledged save', async () => {
  const ui = await setup()
  let fail = true
  const save = async () => { if (fail) throw new Error('Disconnected') }
  try {
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="retry" initialValue="" save={save} />))
    await ui.edit('Keep this rationale')
    await ui.blur()
    assert.match(ui.status(), /Notes not saved: Disconnected/)
    assert.equal(ui.dom.window.sessionStorage.getItem('braintrust-review-note:retry'), 'Keep this rationale')
    fail = false
    await React.act(async () => (ui.container.querySelector('button') as HTMLButtonElement).click())
    assert.equal(ui.status(), 'Notes saved.')
    assert.equal(ui.dom.window.sessionStorage.getItem('braintrust-review-note:retry'), null)

    ui.dom.window.sessionStorage.setItem('braintrust-review-note:recovered', 'Recovered draft')
    const recovered: string[] = []
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="recovered" initialValue="Older saved note" save={async text => { recovered.push(text) }} />))
    assert.deepEqual(recovered, ['Recovered draft'])
    assert.equal(ui.textarea().value, 'Recovered draft')
  } finally { await ui.close() }
})

test('closing the view flushes pending notes immediately', async () => {
  const ui = await setup()
  const writes: string[] = []
  try {
    await React.act(async () => ui.root.render(<ReviewNotes taskKey="close" initialValue="" save={async text => { writes.push(text) }} />))
    await ui.edit('Last note before leaving')
    await React.act(async () => ui.root.render(null))
    assert.deepEqual(writes, ['Last note before leaving'])
  } finally { await ui.close() }
})


test('explicit refresh updates clean notes but retains unsaved and in-flight edits', async () => {
  const ui = await setup()
  const writes: string[] = []
  let finish: (() => void) | undefined
  const save = async (text: string) => { writes.push(text); if (text === 'Unsaved C') await new Promise<void>(resolve => { finish = resolve }) }
  const render = (text: string, version: number) => React.act(async () => ui.root.render(
    <ReviewNotesRefresh.Provider value={version}><ReviewNotes taskKey="refresh-clean" initialValue={text} save={save} /></ReviewNotesRefresh.Provider>))
  try {
    await render('Initial', 0)
    await ui.edit('Saved A'); await ui.blur()
    await render('Stale echo', 0)
    assert.equal(ui.textarea().value, 'Saved A')
    await render('Remote B', 1)
    assert.equal(ui.textarea().value, 'Remote B')
    await ui.edit('Unsaved C')
    await render('Remote D', 2)
    assert.equal(ui.textarea().value, 'Unsaved C')
    await ui.blur()
    await render('Remote E', 3)
    assert.equal(ui.textarea().value, 'Unsaved C')
    await React.act(async () => finish!())
    assert.equal(ui.textarea().value, 'Unsaved C')
    await render('Remote F', 4)
    assert.equal(ui.textarea().value, 'Remote F')
    assert.deepEqual(writes, ['Saved A', 'Unsaved C'])
  } finally { await ui.close() }
})
