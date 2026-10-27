import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createRampartPreview } from '../../src/main/features/rampart/preview-page.ts'
import { browserSpans } from '../../src/main/features/rampart/model-policy.ts'

import { getShortcut, BROWSER_SHORTCUTS, normalizeAcceleratorForCompare } from '../../src/shared/shortcuts/contracts.ts'
import type { GateDecision } from '@nationaldesignstudio/rampart-edge'

test('localized validator PII preserves its surrounding public paragraph', () => {
  const text = 'Public update. My SSN is 452-78-1934. More public text.'
  const start = text.indexOf('452-78-1934')
  const decision = { model: {}, verdict: 'BLOCK', spans: [
    { start, end: start + 11, source: 'validator' },
  ] } as unknown as GateDecision
  assert.deepEqual(browserSpans(text, decision), [{ start, end: start + 11 }])
})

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

// Unit tests exercise grouping and async ownership; the native suite verifies
// that this layer really conceals glyphs, follows geometry, and restores fields.
function masks() {
  let ranges: Range[] = [], overflow = false, status = '', scheduled = 0, updates = 0, disposed = false
  let regions: { key: object; ranges: Range[]; revealed?: boolean; reveal?: (visible?: boolean) => void }[] = []
  return {
    update(next: Range[], exceeded: boolean, nextRegions: typeof regions) { ranges = next; overflow = exceeded; regions = nextRegions; updates++ },
    status(message: string) { status = message },
    schedule() { scheduled++ },
    owned() { return false },
    dispose() { ranges = []; disposed = true },
    get text() { return ranges.map(range => range.toString()).join('') },
    get ranges() { return ranges },
    get overflow() { return overflow },
    get message() { return status },
    get scheduled() { return scheduled },
    get updates() { return updates },
    get disposed() { return disposed },
    get regions() { return regions },
  }
}

test('unchecked text cannot start a reveal that inference would discard', async () => {
  await withPage('<p>Customer: Elena Marquez</p>', () => {
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    assert.equal(layer.text, 'Customer: Elena Marquez')
    assert.equal(layer.regions[0].reveal, undefined, 'pending whole-block masks are not interactive')
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 10, end: 23 }] }]))
    assert.equal(layer.text, 'Elena Marquez')
    assert.equal(typeof layer.regions[0].reveal, 'function')
    layer.regions[0].reveal!()
    assert.equal(layer.text, '')
    assert.match(layer.message, /1 revealed/)
    preview.dispose()
  })
  await withPage('<p>Customer: Elena Marquez</p>', () => {
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    preview.fail(snapshot.revision)
    assert.equal(layer.regions[0].reveal, undefined, 'failed inference also leaves unchecked text covered')
    assert.equal(layer.text, 'Customer: Elena Marquez')
    preview.dispose()
  })
})

test('temporary reveal and re-cover preserve neighboring coverage, inline nodes, and the span key', async () => {
  await withPage('<p>My landlord <b>Hope</b> <i>Lane</i> is here.</p><p>elena@example.net</p>', page => {
    const original = page.window.document.body.innerHTML, name = page.window.document.querySelector('b')!.firstChild
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 12, end: 21 }] }, { spans: [{ start: 0, end: 17 }] }]))
    assert.equal(layer.regions[0].ranges.length, 3)
    const key = layer.regions[0].key
    layer.regions[0].reveal!()
    assert.equal(layer.text, 'elena@example.net')
    assert.match(layer.message, /1 details covered · 1 revealed/)
    assert.equal(page.window.document.body.innerHTML, original)
    assert.equal(page.window.document.querySelector('b')!.firstChild, name)
    assert.equal(layer.regions[0].key, key)
    assert.equal(layer.regions[0].revealed, true)
    layer.regions[0].reveal!(false)
    assert.equal(layer.text, 'Hope Laneelena@example.net')
    assert.equal(layer.regions[0].key, key)
    assert.equal(layer.regions[0].revealed, false)
    assert.equal(page.window.document.body.innerHTML, original)
    preview.dispose()
  })
})

test('revealed spans survive unrelated updates but changed text is covered again', async () => {
  await withPage('<p id="name">Elena Marquez</p><p id="public">Public update</p>', page => {
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 0, end: 13 }] }, { spans: [] }]))
    const staleReveal = layer.regions[0].reveal!
    staleReveal()
    page.window.document.querySelector('#public')!.textContent = 'New public update'
    const next = preview.read()!
    assert.deepEqual(next.texts, ['New public update'])
    assert.equal(layer.text, 'New public update')
    assert(preview.apply(next.revision, [{ spans: [] }]))
    assert.equal(layer.text, '')
    page.window.document.querySelector('#name')!.textContent = 'Daniel Okafor'
    staleReveal()
    assert.equal(layer.text, 'Daniel Okafor', 'an old click callback cannot reveal replacement text')
    preview.dispose()
    staleReveal()
    assert.equal(layer.text, '')
  })
})

test('inline spans are covered without replacing text nodes or reading field values', async () => {
  await withPage('<p id="private">My landlord <b>Hope</b> <i>Lane</i> is here.</p><p id="public">Engineering is on track.</p><input type="password">', page => {
    const document = page.window.document, original = document.body.innerHTML
    const name = document.querySelector('b')!.firstChild
    Object.defineProperty(document.querySelector('input')!, 'value', { get() { throw Error('Must not read credentials') } })
    const layer = masks(), preview = createRampartPreview(layer)
    assert.equal(layer.text, 'My landlord Hope Lane is here.Engineering is on track.')
    const snapshot = preview.read()!
    assert.deepEqual(snapshot.texts, ['My landlord Hope Lane is here.', 'Engineering is on track.'])
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 12, end: 21 }] }, { spans: [] }]))
    assert.equal(layer.text, 'Hope Lane')
    assert.equal(document.body.innerHTML, original)
    assert.equal(document.querySelector('b')!.firstChild, name)
    assert.equal(preview.read(), null)
    preview.dispose()
    assert(layer.disposed)
    assert.equal(document.body.innerHTML, original)
  })
})

test('whitespace-only blocks do not spend the model budget or shift inline spans', async () => {
  await withPage(`${'<div> </div>'.repeat(150)}<p>My landlord <b>Hope</b> <i>Lane</i> is here.</p><div>\n\t </div><p>Public update</p>`, () => {
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    assert.deepEqual(snapshot.texts, ['My landlord Hope Lane is here.', 'Public update'])
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 12, end: 21 }] }, { spans: [] }]))
    assert.equal(layer.text, 'Hope Lane')
    assert.equal(layer.overflow, false)
    preview.dispose()
  })
})

test('large pages drain bounded batches instead of rejecting all text', async () => {
  // All four former document limits are ordinary page shapes, not errors.
  for (const html of ['<p>Public update</p>'.repeat(301), `<p>${'a'.repeat(15001)}</p>`, '<p>a</p>'.repeat(2001), `<p>${'a'.repeat(7000)}</p>`.repeat(5)]) {
    await withPage(html, page => {
      const original = page.window.document.body.innerHTML, layer = masks(), preview = createRampartPreview(layer)
      let batches = 0, snapshot
      while ((snapshot = preview.read())) {
        assert(snapshot.texts.length <= 24)
        assert(snapshot.texts.every(text => text.length <= 8000))
        assert(snapshot.texts.reduce((sum, text) => sum + text.length, 0) <= 32000)
        assert(preview.apply(snapshot.revision, snapshot.texts.map(() => ({ spans: [] }))))
        batches++
        assert(batches < 150)
      }
      assert(batches > 1)
      assert.equal(layer.overflow, false)
      assert.equal(layer.text, '')
      assert.equal(layer.message, '0 details covered')
      preview.dispose()
      assert.equal(page.window.document.body.innerHTML, original)
    })
  }
})

test('hidden markup and indentation do not starve rendered text; newly shown text is covered', async () => {
  await withPage(`<style>.hidden{display:none}</style>${'<div>   \n </div>'.repeat(2100)}<div class="hidden"><p>Hidden private text</p></div><p>  Public <b>inline</b> text.  </p>`, page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    assert.deepEqual(first.texts, ['Public inline text.'])
    assert(preview.apply(first.revision, [{ spans: [] }]))
    page.window.document.querySelector('.hidden')!.className = ''
    const next = preview.read()!
    assert.deepEqual(next.texts, ['Hidden private text'])
    assert.equal(layer.text, 'Hidden private text')
    preview.dispose()
  })
})

test('unrelated live updates do not discard an in-flight batch, but replaced text stays covered', async () => {
  await withPage('<p id="stable">Stable text</p><p id="changing">Old text</p>', page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    page.window.document.querySelector('#changing')!.textContent = 'New private text'
    assert(preview.apply(first.revision, [{ spans: [] }, { spans: [] }]))
    assert.equal(layer.text, 'New private text')
    const next = preview.read()!
    assert.deepEqual(next.texts, ['New private text'])
    assert.equal(preview.apply(first.revision, [{ spans: [] }]), false)
    assert(preview.apply(next.revision, [{ spans: [] }]))
    assert.equal(layer.text, '')
    preview.dispose()
  })
})

test('long blocks preserve UTF-16 spans across chunk overlaps and do not uncover unscanned tails', async () => {
  const secret = 'elena@example.net'
  const text = 'x '.repeat(2997) + secret + ' y'.repeat(4000) + '😀 tail@example.net'
  await withPage(`<p>${text}</p>`, () => {
    const layer = masks(), preview = createRampartPreview(layer)
    let snapshot, batches = 0
    while ((snapshot = preview.read())) {
      const results = snapshot.texts.map(text => ({ spans: [...text.matchAll(/[a-z]+@example\.net/g)].map(match => ({ start: match.index, end: match.index + match[0].length })) }))
      assert(preview.apply(snapshot.revision, results))
      if (++batches === 1) assert.equal(layer.text, text, 'unchecked tail remains concealed')
    }
    assert.equal(layer.text, 'elena@example.nettail@example.net')
    assert.equal(layer.regions.length, 2, 'overlap detections merge into a single detail')
    preview.dispose()
  })
})

test('failed batches remain covered while the rest of a large page can finish', async () => {
  await withPage('<p>Public update</p>'.repeat(30), () => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    preview.fail(first.revision)
    const next = preview.read()!
    assert.equal(next.texts.length, 6)
    assert(preview.apply(next.revision, next.texts.map(() => ({ spans: [] }))))
    assert.equal(preview.read(), null)
    assert.equal(layer.text, 'Public update'.repeat(24))
    assert.match(layer.message, /unavailable/)
    assert(layer.regions.every(region => !region.reveal))
    preview.dispose()
  })
})

test('new content is covered before a stale response can reveal it', async () => {
  await withPage('<p>Elena Marquez</p>', async page => {
    const layer = masks(), preview = createRampartPreview(layer), old = preview.read()!
    const paragraph = page.window.document.querySelector('p')!
    paragraph.textContent = 'daniel.okafor@example.net'
    assert.equal(preview.apply(old.revision, [{ spans: [{ start: 0, end: 13 }] }]), false)
    assert.equal(layer.text, paragraph.textContent)
    const current = preview.read()!
    assert.deepEqual(current.texts, ['daniel.okafor@example.net'])
    assert(preview.apply(current.revision, [{ spans: [{ start: 0, end: current.texts[0].length }] }]))
    paragraph.firstChild!.textContent = 'Updated public label'
    await Promise.resolve()
    preview.dispose()
    assert.equal(paragraph.textContent, 'Updated public label')
  })
})

test('only changed blocks are covered and submitted again; public neighbors remain readable', async () => {
  await withPage('<p id="private">Elena Marquez</p><p id="public">Public update</p>', page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    assert(preview.apply(first.revision, [{ spans: [{ start: 0, end: 13 }] }, { spans: [] }]))
    page.window.document.querySelector('#private')!.textContent = 'New private value'
    const next = preview.read()!
    assert.deepEqual(next.texts, ['New private value'])
    assert.equal(layer.text, 'New private value')
    assert(preview.apply(next.revision, [{ spans: [] }]))
    assert.equal(layer.text, '')
    preview.dispose()
  })
})

test('selected labels, textarea values and editable text are classified locally', async () => {
  await withPage('<select><option>Elena Marquez</option></select><textarea>Fictional secret</textarea><div contenteditable>Secret</div><p>Public update</p>', page => {
    const select = page.window.document.querySelector('select')!
    Object.defineProperty(select, 'value', { get() { throw Error('Must not inspect fields') } })
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    assert.deepEqual(snapshot.texts, ['Secret', 'Public update', 'Elena Marquez', 'Fictional secret'])
    assert(preview.apply(snapshot.revision, snapshot.texts.map(() => ({ spans: [] }))))
    assert.equal(layer.text, '')
    preview.dispose()
    assert.equal(select.textContent, 'Elena Marquez')
  })
})

test('style and class animation preserves results and schedules geometry without inference', async () => {
  await withPage('<p>Elena Marquez</p>', async page => {
    const paragraph = page.window.document.querySelector('p')!, layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    for (let frame = 0; frame < 8; frame++) {
      paragraph.style.transform = `translateX(${frame}px)`
      paragraph.className = `frame-${frame}`
      await Promise.resolve()
    }
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 0, end: 13 }] }]))
    paragraph.style.opacity = '0.9'
    await Promise.resolve()
    assert.equal(preview.read(), null)
    assert.equal(layer.text, 'Elena Marquez')
    assert(layer.scheduled >= 8)
    preview.dispose()
  })
})

test('editing scope changes retain classification but replacement editable text is rechecked', async () => {
  await withPage('<p>Public update</p><div contenteditable>Elena Marquez</div>', page => {
    const layer = masks(), preview = createRampartPreview(layer), before = preview.read()!
    assert.deepEqual(before.texts, ['Public update', 'Elena Marquez'])
    page.window.document.querySelector('div')!.removeAttribute('contenteditable')
    assert(preview.apply(before.revision, [{ spans: [] }, { spans: [{ start: 0, end: 13 }] }]))
    assert.equal(preview.read(), null)
    assert.equal(layer.text, 'Elena Marquez')
    page.window.document.querySelector('div')!.textContent = 'Replacement contact'
    assert.deepEqual(preview.read()!.texts, ['Replacement contact'])
    preview.dispose()
  })
})

test('detached and reinserted rows retain node identity and later site edits', async () => {
  await withPage('<p>Elena Marquez</p>', async page => {
    const row = page.window.document.querySelector('p')!, node = row.firstChild
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    assert(preview.apply(snapshot.revision, [{ spans: [{ start: 0, end: 13 }] }]))
    row.remove()
    await Promise.resolve()
    assert.equal(preview.read(), null)
    assert.equal(layer.text, '')
    assert.equal(row.firstChild, node)
    page.window.document.body.append(row)
    const next = preview.read()!
    assert(preview.apply(next.revision, [{ spans: [{ start: 0, end: 13 }] }]))
    row.remove()
    row.firstChild!.textContent = 'Updated by site while detached'
    preview.dispose()
    page.window.document.body.append(row)
    assert.equal(row.textContent, 'Updated by site while detached')
  })
})

test('invalid results never partially reveal a batch and failure preserves masks', async () => {
  await withPage('<p>Fictional private text</p><p>Another secret</p>', () => {
    const layer = masks(), preview = createRampartPreview(layer), snapshot = preview.read()!
    for (const spans of [[{ start: -1, end: 9 }], [{ start: 0, end: 100 }], [{ start: 0, end: 3 }, { start: 2, end: 5 }], [{ start: 0.5, end: 2 }]]) {
      assert.throws(() => preview.apply(snapshot.revision, [{ spans: [] }, { spans }]))
      assert.equal(layer.text, snapshot.texts.join(''))
    }
    preview.fail(snapshot.revision)
    assert.equal(layer.text, snapshot.texts.join(''))
    assert.match(layer.message, /unavailable/)
    preview.dispose()
  })
})

test('failure of an old inference does not consume a newer pending update', async () => {
  await withPage('<p>Original</p>', page => {
    const layer = masks(), preview = createRampartPreview(layer), old = preview.read()!
    page.window.document.querySelector('p')!.textContent = 'Latest content'
    preview.fail(old.revision)
    assert.equal(layer.text, 'Latest content')
    const next = preview.read()!
    assert.deepEqual(next.texts, ['Latest content'])
    assert(preview.apply(next.revision, [{ spans: [] }]))
    assert.equal(layer.text, '')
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

test('new empty fields refresh masking even when classified text is unchanged', async () => {
  await withPage('<p>Public update</p>', page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    assert(preview.apply(first.revision, [{ spans: [] }]))
    const updates = layer.updates
    page.window.document.body.append(page.window.document.createElement('input'))
    assert.equal(preview.read(), null)
    assert(layer.updates > updates)
    preview.dispose()
  })
})

test('trimmed block indentation retains exact inline DOM offsets', async () => {
  await withPage('<p>  Customer: <b>Elena Marquez</b>  </p>', () => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    assert.deepEqual(first.texts, ['Customer: Elena Marquez'])
    assert(preview.apply(first.revision, [{ spans: [{ start:10, end:23 }] }]))
    assert.equal(layer.text, 'Elena Marquez')
    preview.dispose()
  })
})

test('resize queues newly visible text without requiring a DOM mutation', async () => {
  await withPage('<p id="responsive">Contact: elena@example.net</p>', page => {
    const computed = page.window.getComputedStyle.bind(page.window)
    let shown = false
    page.window.getComputedStyle = element => {
      const css = computed(element)
      if (element.id === 'responsive') Object.defineProperty(css, 'display', { value: shown ? 'block' : 'none' })
      return css
    }
    const layer = masks(), preview = createRampartPreview(layer)
    assert.equal(preview.read(), null)
    shown = true
    page.window.dispatchEvent(new page.window.Event('resize'))
    const next = preview.read()!
    assert.deepEqual(next.texts, ['Contact: elena@example.net'])
    assert.equal(layer.text, next.texts[0])
    preview.dispose()
    page.window.dispatchEvent(new page.window.Event('resize'))
    assert.equal(layer.text, '')
  })
})

test('separate attribute mutation deliveries coalesce before the next model boundary', async () => {
  await withPage('<p>Public update</p>', async page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    assert(preview.apply(first.revision, [{ spans: [] }]))
    const computed = page.window.getComputedStyle.bind(page.window)
    let styleReads = 0
    page.window.getComputedStyle = element => { styleReads++; return computed(element) }
    const paragraph = page.window.document.querySelector('p')!
    for (let index = 0; index < 12; index++) {
      paragraph.setAttribute('aria-label', `Update ${index}`)
      await Promise.resolve()
    }
    assert.equal(styleReads, 0, 'attribute delivery does not synchronously walk the document')
    assert.equal(preview.read(), null)
    assert(styleReads > 0 && styleReads < 10, 'one coalesced visibility pass retains arbitrary CSS attribute selectors')
    assert.equal(layer.text, '')
    preview.dispose()
  })
})


test('blank controls and placeholders have no mask; public values clear after classification', async () => {
  await withPage('<input id="search" value="is:issue state:open"><textarea placeholder="Add a comment"></textarea><input type="password"><input type="hidden"><input type="file"><div contenteditable></div>', page => {
    for (const field of page.window.document.querySelectorAll('[type=password],[type=hidden],[type=file]')) {
      Object.defineProperty(field, 'value', { get() { throw Error('Never read credentials or uploads') } })
    }
    const layer = masks(), preview = createRampartPreview(layer), before = preview.read()!
    assert.deepEqual(before.texts, ['is:issue state:open'])
    assert.equal(layer.regions.length, 1, 'only the nonempty search is temporarily pending')
    assert(preview.apply(before.revision, [{ spans: [] }]))
    assert.equal(layer.regions.length, 0)
    const search = page.window.document.querySelector<HTMLInputElement>('#search')!
    search.value = 'fictional@example.net'
    search.dispatchEvent(new page.window.Event('input', { bubbles: true }))
    const next = preview.read()!
    assert.deepEqual(next.texts, ['fictional@example.net'])
    assert(preview.apply(next.revision, [{ spans: [{ start: 0, end: 21 }] }]))
    assert.equal(layer.regions.length, 1)
    search.value = ''
    assert.equal(preview.read(), null)
    assert.equal(layer.regions.length, 0, 'programmatic clearing removes the cover')
    preview.dispose()
  })
})

test('programmatic field replacement rejects stale results; painted aria-hidden mirrors are scanned', async () => {
  await withPage('<div aria-hidden="true"><span>fictional</span><b>@example.net</b></div><input value="is:issue state:open">', page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    assert.deepEqual(first.texts, ['fictional@example.net', 'is:issue state:open'])
    page.window.document.querySelector('input')!.value = 'replacement@example.net'
    preview.apply(first.revision, [{ spans: [{ start: 0, end: 21 }] }, { spans: [] }])
    assert.equal(layer.text, 'fictional@example.net')
    assert.equal(layer.regions.length, 2, 'mirror is masked and replacement input remains pending')
    assert.deepEqual(preview.read()!.texts, ['replacement@example.net'])
    preview.dispose()
  })
})

test('DOM and input changes wake idle scanning without waiting for the poll; dispose releases the wait', async () => {
  await withPage('<p>Public content</p><input>', async page => {
    const preview = createRampartPreview(masks()), first = await preview.next()
    preview.apply(first!.revision, [{ spans: [] }])
    let woke = false
    const change = preview.next().then(snapshot => { woke = true; return snapshot })
    page.window.document.querySelector('p')!.textContent = 'New contact'
    // Flush mutation delivery and its immediate work notification, no timers.
    for (let n = 0; n < 8; n++) await Promise.resolve()
    assert(woke)
    const snapshot = await change
    assert.deepEqual(snapshot!.texts, ['New contact'])
    preview.apply(snapshot!.revision, [{ spans: [] }])
    const typing = preview.next()
    const input = page.window.document.querySelector('input')!
    input.value = 'fictional@example.net'
    input.dispatchEvent(new page.window.Event('input', { bubbles: true }))
    const typed = await typing
    assert.deepEqual(typed!.texts, ['fictional@example.net'])
    preview.apply(typed!.revision, [{ spans: [] }])
    const waiting = preview.next()
    preview.dispose()
    assert.equal(await waiting, null)
  })
})

test('hover cannot reveal a field replaced without a DOM or input event', async () => {
  await withPage('<input value="fictional@example.net">', page => {
    const layer = masks(), preview = createRampartPreview(layer), first = preview.read()!
    preview.apply(first.revision, [{ spans: [{ start: 0, end: 21 }] }])
    const reveal = layer.regions[0].reveal!
    page.window.document.querySelector('input')!.value = 'replacement@example.net'
    assert.equal(reveal(), false)
    assert.equal(layer.regions[0].reveal, undefined, 'replacement remains pending')
    preview.dispose()
  })
})
