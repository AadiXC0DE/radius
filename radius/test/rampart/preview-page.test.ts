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
