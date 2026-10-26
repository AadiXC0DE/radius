import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createRampartPreview } from '../../src/main/features/rampart/preview-page.ts'
import { browserSpans } from '../../src/main/features/rampart/model-policy.ts'
import { getShortcut, BROWSER_SHORTCUTS, normalizeAcceleratorForCompare } from '../../src/shared/shortcuts/contracts.ts'
import type { GateDecision } from '@nationaldesignstudio/rampart-edge'

async function withPage(html: string, run: (page: JSDOM) => Promise<void> | void) {
  const page = new JSDOM(html, { url: 'https://fictional.example/' })
  const keys = ['document', 'MutationObserver', 'NodeFilter'] as const
  const previous = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key))
  for (const key of keys) Object.defineProperty(globalThis, key, { configurable: true, value: page.window[key] })
  try { await run(page) } finally {
    page.window.close()
    keys.forEach((key, index) => {
      if (previous[index]) Object.defineProperty(globalThis, key, previous[index]!)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
}

test('preview groups inline context, restores text, and never reads form values', async () => {
  await withPage('<p id="private">My landlord <b>Hope</b> <i>Lane</i> is here.</p><p id="public">Engineering is on track.</p><input type="password">', page => {
    const input = page.window.document.querySelector('input')!
    Object.defineProperty(input, 'value', { get() { throw Error('Must not read credentials') } })
    const preview = createRampartPreview()
    const snapshot = preview.read()!
    assert.deepEqual(snapshot.texts, ['My landlord Hope Lane is here.', 'Engineering is on track.'])
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 12, end: 21 }] }, { spans: [] }]))
    assert.equal(page.window.document.querySelector('#private')!.textContent, 'My landlord [Protected] is here.')
    assert.equal(page.window.document.querySelector('#public')!.textContent, 'Engineering is on track.')
    assert.equal(preview.read(), null, 'approved unchanged content does not trigger repeated inference')
    preview.dispose()
    assert.equal(page.window.document.querySelector('#private')!.textContent, 'My landlord Hope Lane is here.')
    assert.equal(page.window.document.querySelectorAll('style,[role=status]').length, 0)
  })
})

test('whitespace-only blocks do not spend the model budget or shift inline spans', async () => {
  await withPage(`${'<div> </div>'.repeat(150)}<p id="private">My landlord <b>Hope</b> <i>Lane</i> is here.</p><div>\n\t </div><p id="public">Public update</p>`, page => {
    const original = page.window.document.body.innerHTML
    const preview = createRampartPreview()
    try {
      const snapshot = preview.read()!
      assert.deepEqual(snapshot.texts, ['My landlord Hope Lane is here.', 'Public update'])
      assert(preview.apply(snapshot.revision, [{ spans: [{ start: 12, end: 21 }] }, { spans: [] }]))
      assert.equal(page.window.document.querySelector('#private')!.textContent, 'My landlord [Protected] is here.')
      assert.equal(page.window.document.querySelector('#public')!.textContent, 'Public update')
      assert.notEqual(page.window.getComputedStyle(page.window.document.querySelector('#public')!).visibility, 'hidden')
    } finally { preview.dispose() }
    assert.equal(page.window.document.body.innerHTML, original)
  })
})

test('the model budget accepts 150 nonempty blocks with blank blocks between them', async () => {
  const texts = Array.from({ length: 150 }, (_, index) => `Public update ${index}`)
  await withPage(texts.map(text => `<p>${text}</p>`).join('<div> </div>'), page => {
    const preview = createRampartPreview()
    try {
      const snapshot = preview.read()!
      assert.deepEqual(snapshot.texts, texts)
      assert(preview.apply(snapshot.revision, texts.map(() => ({ spans: [] }))))
      assert.notEqual(page.window.getComputedStyle(page.window.document.querySelector('p:last-of-type')!).visibility, 'hidden')
    } finally { preview.dispose() }
  })
})

test('151 nonempty blocks still exceed the model budget and stay concealed', async () => {
  await withPage('<p>Public update</p>'.repeat(151), page => {
    const preview = createRampartPreview()
    try {
      assert.throws(() => preview.read(), /too large/)
      preview.fail()
      assert.equal(page.window.getComputedStyle(page.window.document.querySelector('p:last-of-type')!).visibility, 'hidden')
    } finally { preview.dispose() }
  })
})

test('new content is concealed before a stale response can reveal it', async () => {
  await withPage('<p id="text">Elena Marquez</p>', async page => {
    const preview = createRampartPreview()
    const old = preview.read()!
    const paragraph = page.window.document.querySelector('#text')!
    paragraph.textContent = 'daniel.okafor@example.net'
    // Even before the MutationObserver callback runs, its pending records must invalidate inference.
    assert.equal(preview.apply(old.revision, [{ spans: [{ start: 0, end: 13 }] }]), false)
    assert.equal(page.window.getComputedStyle(paragraph).visibility, 'hidden')
    const current = preview.read()!
    assert.deepEqual(current.texts, ['daniel.okafor@example.net'])
    assert(preview.apply(current.revision, [{ spans: [{ start: 0, end: current.texts[0].length }] }]))
    assert.equal(paragraph.textContent, '[Protected]')
    paragraph.firstChild!.textContent = 'Updated public label'
    await Promise.resolve()
    preview.dispose()
    assert.equal(paragraph.textContent, 'Updated public label', 'restoration must not overwrite website edits')
  })
})

test('dropdowns are concealed without inspecting their values', async () => {
  await withPage('<select><option>Elena Marquez</option></select><p>Public update</p>', page => {
    const select = page.window.document.querySelector('select')!
    Object.defineProperty(select, 'value', { get() { throw Error('Must not inspect fields') } })
    const preview = createRampartPreview(), snapshot = preview.read()!
    assert.deepEqual(snapshot.texts, ['Public update'])
    assert(preview.apply(snapshot.revision, [{ spans: [] }]))
    assert.equal(page.window.getComputedStyle(select).visibility, 'hidden')
    preview.dispose()
    assert.notEqual(page.window.getComputedStyle(select).visibility, 'hidden')
    assert.equal(select.textContent, 'Elena Marquez')
  })
})

test('style and class animation preserves pending results and does not repeat inference', async () => {
  await withPage('<p>Elena Marquez</p>', async page => {
    const paragraph = page.window.document.querySelector('p')!
    const preview = createRampartPreview(), snapshot = preview.read()!
    for (let frame = 0; frame < 8; frame++) {
      paragraph.style.transform = `translateX(${frame}px)`
      paragraph.className = `frame-${frame}`
      await Promise.resolve()
    }
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 0, end: 13 }] }]))
    paragraph.style.opacity = '0.9'
    await Promise.resolve()
    assert.equal(preview.read(), null)
    assert.equal(paragraph.textContent, '[Protected]')
    assert.notEqual(page.window.getComputedStyle(paragraph).visibility, 'hidden')
    preview.dispose()
  })
})

test('changing editable scope still invalidates classification', async () => {
  await withPage('<p>Public update</p><div contenteditable>Elena Marquez</div>', async page => {
    const preview = createRampartPreview(), before = preview.read()!
    assert.deepEqual(before.texts, ['Public update'])
    page.window.document.querySelector('div')!.removeAttribute('contenteditable')
    assert.equal(preview.apply(before.revision, [{ spans: [] }]), false)
    assert.deepEqual(preview.read()!.texts, ['Public update', 'Elena Marquez'])
    preview.dispose()
  })
})

test('detached rows restore before their records are discarded and preserve later site edits', async () => {
  await withPage('<p>Elena Marquez</p>', async page => {
    const row = page.window.document.querySelector('p')!
    const preview = createRampartPreview(), snapshot = preview.read()!
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 0, end: 13 }] }]))
    row.remove()
    await Promise.resolve()
    preview.read()
    assert.equal(row.textContent, 'Elena Marquez')
    page.window.document.body.append(row)
    await Promise.resolve()
    const next = preview.read()!
    assert(preview.apply(next.revision, [{ spans: [{ start: 0, end: 13 }] }]))
    row.remove()
    row.firstChild!.textContent = 'Updated by site while detached'
    preview.dispose()
    page.window.document.body.append(row)
    assert.equal(row.textContent, 'Updated by site while detached')
  })
})

test('invalid inference and scan limits leave content concealed and allow restoration', async () => {
  await withPage('<p>Fictional private text</p>', page => {
    const preview = createRampartPreview(), snapshot = preview.read()!
    assert.throws(() => preview.apply(snapshot.revision, [{ spans: [{ start: -1, end: 9 }] }]))
    preview.fail()
    assert.equal(page.window.getComputedStyle(page.window.document.querySelector('p')!).visibility, 'hidden')
    preview.dispose()
    assert.equal(page.window.document.querySelector('p')!.textContent, 'Fictional private text')
  })
  await withPage(`<p>${'a'.repeat(8001)}</p>`, page => {
    const preview = createRampartPreview()
    assert.throws(() => preview.read(), /too large/)
    preview.fail()
    assert.equal(page.window.getComputedStyle(page.window.document.querySelector('p')!).visibility, 'hidden')
    preview.dispose()
  })
})

test('browser policy does not let a pattern explain away an unresolved model block', () => {
  const text = 'Elena at elena@example.net'
  const decision = { model: {}, spans: [], verdict: 'BLOCK' } as unknown as GateDecision
  assert.deepEqual(browserSpans(text, decision), [{ start: 0, end: text.length }])
  assert.throws(() => browserSpans(text, { ...decision, model: null } as unknown as GateDecision))
  assert.deepEqual(browserSpans('Public project update', { ...decision, verdict: 'ALLOW' }), [])
})

test('preview is a packaged main-process developer command with a unique default shortcut', () => {
  const shortcut = getShortcut('dev-tools.toggle-rampart-preview')!
  assert.equal(shortcut.target, 'main')
  assert.equal(shortcut.menu?.menuId, 'developer')
  assert.equal(shortcut.accelerator, 'Alt+Shift+CommandOrControl+P')
  const accelerator = normalizeAcceleratorForCompare(shortcut.accelerator!, 'darwin')
  assert.equal(BROWSER_SHORTCUTS.filter(entry => entry.accelerator && normalizeAcceleratorForCompare(entry.accelerator, 'darwin') === accelerator).length, 1)
})
