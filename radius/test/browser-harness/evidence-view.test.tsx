import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { CapturedHtml, EvidenceInspector, EvidenceValue, readableEvidenceText, sourceUrl } from '../../../tools/agent-harness/braintrust-custom-views/evidence.tsx'
import replayView from '../../../tools/agent-harness/braintrust-custom-views/eval-replay.trace-view.tsx'
import { checkpointContext } from '../../../tools/agent-harness/braintrust-custom-views/checkpoint-evidence.tsx'

test('checkpoint comparison view shows the matched representation instead of independently normalized context', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const comparison = {
    source: 'innerText', normalization: 'none',
    actual: { value: '2\n2\nBedrooms', start: 40000, end: 40012, length: 50000, truncated: true },
    rawActual: { value: '2\n2\nBedrooms', start: 40000, end: 40012, length: 50000, truncated: true },
    expected: { value: '2\n2\nBedrooms', start: 0, end: 12, length: 12, truncated: false },
  }
  try {
    await React.act(async () => root.render(<EvidenceInspector title="Text proof" isCheckpoint data={{ metadata: { assertions: [{
      target: 'listing card', matcher: 'toContainText', ok: true, expected: '2\n2\nBedrooms', actual: comparison.actual.value,
      evidenceJson: JSON.stringify({ version: 1, text: comparison.actual.value, context: 'WRONG REPRESENTATION: 22Bedrooms', tables: [], notes: [], comparison }),
    }] } }} />))
    assert.equal(container.querySelector('[data-source-text]')?.textContent, '2\n2\nBedrooms')
    assert.match(container.textContent ?? '', /Compared innerText · normalization: none/)
    assert.match(container.textContent ?? '', /matching used the complete text/)
    assert.match(container.textContent ?? '', /"value": "2\\n2\\nBedrooms"/)
    await React.act(async () => root.render(<EvidenceInspector title="Clipped proof" isCheckpoint data={{ metadata: { assertions: [{
      target: 'listing card', matcher: 'toContainText', ok: false, actual: '22Bedrooms', textComparison: '[truncated]',
    }] } }} />))
    assert.match(container.textContent ?? '', /Comparison metadata was truncated or is incomplete/)
    assert.equal(container.querySelector('[data-source-text]')?.textContent, '22Bedrooms')
  } finally { await React.act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous) }
})

test('checkpoint groups repeated source reads and exposes captured table notes and offscreen placement', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const evidence = { version: 1, url: 'https://example.test', capturedAt: '2026-10-01T20:49:00Z', complete: true, placement: 'outside viewport', context: 'Classic 25kg. Brazil 10kg.', notes: ['Brazil carry-on exception: 10kg.'], tables: [{ rows: [[{ text: 'Classic', header: true, rowSpan: 1, colSpan: 1 }, { text: '25kg', header: false, rowSpan: 1, colSpan: 2 }]] }] }
  const assertions = [
    { target: 'Economy panel', matcher: 'toHaveTableCell', cell: { row: 'Other routes', column: 'Classic' }, ok: true, expected: '25kg', actual: '25kg', evidence },
    { target: 'Economy panel', matcher: 'toContainText', ok: true, expected: '10kg', actual: 'Classic 25kg. Brazil 10kg.', evidence: { ...evidence, capturedAt: '2026-10-01T20:49:01Z' } },
  ]
  try {
    await React.act(async () => root.render(<EvidenceInspector title="Verify" isCheckpoint data={{ input: { claim: 'Baggage limits' }, metadata: { assertions } }} />))
    assert.equal(container.querySelectorAll('[data-source-evidence]').length, 1)
    assert.equal(container.querySelectorAll('[data-assertion-check]').length, 2)
    assert.equal(container.querySelector('td')?.colSpan, 2)
    assert.match(container.querySelector('[data-source-notes]')?.textContent ?? '', /Brazil carry-on exception: 10kg/)
    assert.match(container.textContent ?? '', /checkpoint image does not show this source/)
    assert.match(container.textContent ?? '', /Row “Other routes” → column “Classic”/)
    assert.equal(container.querySelector('td mark')?.textContent, '25kg')
    const encoded = assertions.map(({ evidence, ...assertion }) => ({ ...assertion, evidenceJson: JSON.stringify(evidence) }))
    await React.act(async () => root.render(<EvidenceInspector title="Stored checkpoint" isCheckpoint data={{ metadata: { assertions: encoded } }} />))
    assert.equal(container.querySelector('td')?.colSpan, 2)
    await React.act(async () => root.render(<EvidenceInspector title="Truncated checkpoint" isCheckpoint data={{ metadata: { assertions: [{ ...assertions[0], evidence: { ...evidence, tables: [{ rows: ['[truncated: max journal depth reached]'] }] } }] } }} />))
    assert.equal(container.querySelector('table'), null)
    assert.match(container.textContent ?? '', /Table structure was truncated during recording/)
    assert.match(container.querySelector('[data-source-notes]')?.textContent ?? '', /Brazil/)
  } finally { await React.act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous) }
})

test('older checkpoints can reveal matching recorded AX content without inventing cell relationships', () => {
  const tree = '- main:\n  - tabpanel "Economy":\n    - table:\n      - row:\n        - columnheader: Classic\n      - row:\n        - cell: 25kg\n    - paragraph: Brazil exception 10kg.\n  - heading "Unrelated footer"'
  const checkpoint = { metadata: { assertions: [{ expected: '25kg' }, { expected: '10kg' }] } }
  const context = checkpointContext(checkpoint, [{ metadata: { review_data: { returned: JSON.stringify({ result: { tree } }) } } }])
  assert.ok(context)
  assert.match(context.excerpt, /Brazil exception 10kg/)
  assert.doesNotMatch(context.excerpt, /Unrelated footer/)
  assert.equal(checkpointContext(checkpoint, [{ metadata: { review_data: { returned: 'No recorded tree' } } }]), null)
})

test('review renders hidden source as inert tables and distinguishes unavailable API evidence', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  try {
    await React.act(async () => root.render(<CapturedHtml html={'<div style="display:none"><table><tr><th>Economy</th><td onclick="steal()">7 kg</td></tr></table></div><script>steal()</script><img src="https://example.test/tracker"><iframe src="https://example.test"></iframe>'} />))
    assert.equal(container.querySelector('td')?.textContent, '7 kg')
    assert.equal(container.querySelectorAll('script,img,iframe,[onclick],[style*="display: none"]').length, 0)
    assert.match(container.textContent ?? '', /Original CSS and visibility are not reproduced/)
    await React.act(async () => root.render(<EvidenceInspector title="Older read" isCheckpoint={false} data={{ output: { truncated: true, preview: 'Only first characters' } }} />))
    assert.match(container.textContent ?? '', /missing text cannot be recovered/)
    const api = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'API calls')!
    await React.act(async () => api.click())
    assert.match(container.textContent ?? '', /API call receipts were not captured/)
    await React.act(async () => root.render(<EvidenceInspector title="Captured read" isCheckpoint={false} data={{ metadata: { review_payload: { type: 'braintrust_attachment', key: 'unresolved' }, review_data: { returned: 'Full source', api: { operations: [{ id: 1, method: 'tab.read', status: 'returned', args: { value: [] }, result: { value: 'Offscreen result', complete: true } }] } } } }} />))
    const operations = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'API calls (1)')!
    await React.act(async () => operations.click())
    assert.match(container.textContent ?? '', /Offscreen result/)
    assert.doesNotMatch(container.textContent ?? '', /did not provide a download URL/)
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})

test('checkpoint page checks stay separate from suspect, missing, and unloadable images', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const base = { decisive: true, assertions: [{ ok: true, matcher: 'toContainText', target: 'table' }] }
  try {
    await React.act(async () => root.render(<EvidenceInspector title="Checkpoint" isCheckpoint data={{ metadata: { ...base, visual_evidence: { status: 'missing' } } }} />))
    assert.match(container.textContent ?? '', /Page checks passed/)
    assert.match(container.textContent ?? '', /Visual evidence missing/)
    await React.act(async () => root.render(<EvidenceInspector title="Checkpoint" isCheckpoint data={{ metadata: { ...base, screenshot: { src: 'https://example.test/blank.png' }, visual_evidence: { status: 'suspect', reason: 'uniform-image' } } }} />))
    assert.match(container.textContent ?? '', /may be a legitimate blank page/)
    assert.match(container.textContent ?? '', /Page checks passed/)
    await React.act(async () => container.querySelector('img')!.dispatchEvent(new dom.window.Event('error')))
    assert.match(container.textContent ?? '', /image could not be captured or loaded/)
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})

test('selecting a child retains the task answer and insufficient evidence clears success without discarding tags', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const updates: any[] = []
  const parent = { id: 'root-row', span_id: 'root', root_span_id: 'root', children: ['child'], data: { tags: ['existing'], metrics: { start: 1, end: 5 } } }
  const child = { id: 'child-row', span_id: 'child', root_span_id: 'root', children: [], data: { span_attributes: { name: 'Read table', type: 'tool' }, metrics: { start: 2, end: 3 } } }
  const trace = { rootSpanId: 'root', selectedSpanId: 'child', spanOrder: ['root', 'child'], spans: { root: parent, child }, fetchSpanFields: async () => ({ root: { input: { task: 'Find baggage allowance' }, output: 'The final answer', metadata: { human_critique: 'Existing note' } }, child: { input: { code: 'return table' }, output: '7 kg' } }), update: async (update: any) => { updates.push(update); return { transactionId: 'saved' } } }
  const Component = replayView.component
  try {
    await React.act(async () => root.render(<Component trace={trace} span={child} />))
    assert.match(container.textContent ?? '', /The final answer/)
    assert.equal(container.querySelector('textarea')?.value, 'Existing note')
    const insufficient = Array.from(container.querySelectorAll('button')).find((b) => /Insufficient evidence/.test(b.textContent ?? ''))!
    assert.ok(insufficient)
    await React.act(async () => insufficient.click())
    assert.equal(updates.length, 1)
    assert.deepEqual(updates[0].target, { spanId: 'root' })
    assert.equal(updates[0].scores.human_performance, null)
    assert.equal(updates[0].metadata.human_evidence_span, 'child')
    assert.equal(updates[0].tags, undefined, 'historical tags remain unchanged')
    assert.equal(updates[0].scores.human_success, undefined)
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})


test('checkpoint cells discard formatting whitespace in the preview and preserve exact text', async () => {
  const value = '\n   \n'.repeat(120) + '  Economy Lite\n\n    Carry-on baggage\n1 piece up to 7kg (15lb)\n' + '\n'.repeat(100)
  const normalized = 'Economy Lite\nCarry-on baggage\n1 piece up to 7kg (15lb)'
  assert.equal(readableEvidenceText(value), normalized)
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  try {
    await React.act(async () => root.render(<EvidenceValue value={[{ ok: true, matcher: 'toContainText', expected: '7kg', actual: value }]} />))
    const cells = container.querySelectorAll('td')
    assert.equal(cells[3].querySelector('[data-evidence-text]')?.textContent, normalized)
    assert.equal((cells[3].querySelector('[data-evidence-text]') as HTMLElement).style.maxHeight, '160px')
    assert.equal(cells[3].querySelector('details')?.open, false)
    assert.equal(cells[3].querySelector('[data-exact-text]')?.textContent, value)
    assert.equal(cells[0].querySelector('code')?.style.whiteSpace, 'nowrap')
    const code = 'if (ok) {\n    await run()\n}\n'
    await React.act(async () => root.render(<EvidenceValue value={{ code }} />))
    assert.equal(container.querySelector('pre')?.textContent, code)
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})

test('playback follows steps only inside the right pane and controls stay outside the recording', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const viewport = { width: 1024, height: 640 }
  const read = { at: 34, kind: 'read', effect: 'Searched the page text for "baggage": 1 match (1 on screen)', ok: true, viewport, read: { total: 1, counted: 1, counts: { visible: 1 }, matches: [{ text: 'baggage', rect: { x: 148, y: 513, width: 122, height: 40 }, visibility: 'visible' }] } }
  const click = { at: 35, kind: 'pointer', effect: 'Clicked a result', ok: true, viewport, point: { x: 148, y: 513 } }
  const parent = { id: 'root', span_id: 'root', root_span_id: 'root', children: ['child'], data: { metrics: { start: 0, end: 60 } } }
  const child = { id: 'child', span_id: 'child', root_span_id: 'root', children: [], data: { span_attributes: { name: 'Search page', type: 'tool' }, metrics: { start: 33, end: 36 } } }
  const trace = { rootSpanId: 'root', selectedSpanId: 'child', spanOrder: ['root', 'child'], spans: { root: parent, child }, fetchSpanFields: async () => ({ root: { metadata: { recording: { src: 'data:video/mp4;base64,' }, recording_started_at: 0, recording_duration_s: 60 } }, child: { metadata: { review_events: [read, click] } } }), update: async () => ({ transactionId: 'unused' }) }
  const Component = replayView.component
  const scrollCalls: string[] = []
  dom.window.HTMLElement.prototype.scrollIntoView = function () {
    scrollCalls.push(this.id)
    dom.window.document.documentElement.scrollTop = 900
  }
  dom.window.document.documentElement.scrollTop = 250
  try {
    await React.act(async () => root.render(<Component trace={trace} span={child} />))
    const video = container.querySelector('video')!
    const recording = container.querySelector<HTMLElement>('[data-recording-section]')!
    const left = container.querySelector('[data-review-column="left"]')!
    const right = container.querySelector('[data-review-column="right"]')!
    const evidence = container.querySelector('[aria-label="Checkpoint and step evidence"]')!
    const controls = container.querySelector('[aria-label="Playback controls"]')!
    const frame = container.querySelector('[data-recording-frame]')!
    const steps = container.querySelector('[aria-label="Trace steps"]') as HTMLElement
    const row = container.querySelector('#eval-replay-row-0') as HTMLElement
    assert.ok(recording.contains(video) && !left.contains(video) && left.contains(evidence))
    assert.equal(recording.style.gridColumn, '1 / -1')
    assert.equal(recording.nextElementSibling, left)
    assert.equal(left.nextElementSibling, right)
    assert.equal(video.style.width, '100%')
    assert.equal(video.style.height, 'auto')
    assert.equal(video.style.maxHeight, '')
    assert.ok(left.contains(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Pass')!))
    assert.ok(left.contains(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Fail')!))
    assert.ok(right.contains(steps) && !right.contains(evidence))
    assert.ok(video.compareDocumentPosition(evidence) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)
    assert.equal(video.controls, false)
    assert.equal(frame.contains(controls), false)
    assert.ok(frame.parentElement?.nextElementSibling === controls, 'controls follow the recording scroll viewport')
    assert.equal(steps.style.overflowY, 'auto')
    Object.defineProperty(steps, 'clientHeight', { value: 200 })
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect
    steps.getBoundingClientRect = () => rect(100, 200)
    row.getBoundingClientRect = () => rect(380 - steps.scrollTop, 450)
    Array.from(row.querySelectorAll<HTMLElement>('[data-current-event]')).forEach((event, i) => {
      event.getBoundingClientRect = () => rect(410 + i * 170 - steps.scrollTop, 20)
    })
    Object.defineProperties(video, { videoWidth: { value: 616 }, videoHeight: { value: 778 }, clientWidth: { value: 452 }, clientHeight: { value: 460 }, duration: { value: 65 } })
    await React.act(async () => { video.currentTime = 34.2; video.dispatchEvent(new dom.window.Event('loadedmetadata')); video.dispatchEvent(new dom.window.Event('timeupdate')) })
    const highlight = container.querySelector('[data-review-highlight]') as HTMLElement
    assert.ok(highlight)
    assert.equal(scrollCalls.length, 0)
    assert.equal(dom.window.document.documentElement.scrollTop, 250)
    assert.equal(steps.scrollTop, 130, 'bring the active read into view within the pane')
    assert.equal((container.querySelector('#eval-replay-row-0') as HTMLElement).style.background, 'rgb(238, 242, 255)')
    assert.ok(Math.abs(parseFloat(highlight.style.top) - 308.6015625 / 778 * 100) < 0.0001)
    assert.ok(Math.abs(parseFloat(highlight.style.height) - 24.0625 / 778 * 100) < 0.0001)
    assert.match(container.textContent ?? '', /1 in page viewport/)
    assert.doesNotMatch(container.textContent ?? '', /1 on screen/)
    await React.act(async () => { video.currentTime = 35.2; video.dispatchEvent(new dom.window.Event('timeupdate')) })
    assert.equal(steps.scrollTop, 300, 'follow a later event inside the same tall tool call')
    assert.equal(container.querySelector('[data-review-highlight]'), null)
    const cursor = container.querySelector('[data-review-cursor]') as HTMLElement
    assert.ok(cursor)
    assert.equal(cursor.tagName, 'CANVAS', 'library cursor renders within the full overlay canvas')
    assert.equal(parseFloat(cursor.style.inset), 0)
    const cursorLabel = container.querySelector('[data-review-cursor-label]') as HTMLElement
    assert.ok(Math.abs(parseFloat(cursorLabel.style.top) - (308.6015625 / 778 * parseFloat(cursor.style.height) + 22)) < 0.0001)
    await React.act(async () => { video.currentTime = 33.2; video.dispatchEvent(new dom.window.Event('timeupdate')) })
    assert.equal(steps.scrollTop, 280, 'seeking backward aligns the top of a tall step')
    assert.equal(scrollCalls.length, 0)
    assert.equal(dom.window.document.documentElement.scrollTop, 250)

    let paused = true
    Object.defineProperty(video, 'paused', { get: () => paused })
    video.play = async () => { paused = false; video.dispatchEvent(new dom.window.Event('play')) }
    video.pause = () => { paused = true; video.dispatchEvent(new dom.window.Event('pause')) }
    await React.act(async () => (controls.querySelector('[aria-label="Play recording"]') as HTMLButtonElement).click())
    assert.equal(paused, false)
    await React.act(async () => (controls.querySelector('[aria-label="Pause recording"]') as HTMLButtonElement).click())
    assert.equal(paused, true)
    assert.ok(controls.querySelector('[aria-label="Play recording"]'))
    assert.equal(video.controls, false, 'paused recordings have no native control overlay')
    await React.act(async () => video.dispatchEvent(new dom.window.Event('durationchange')))
    const seek = controls.querySelector('[aria-label="Recording position"]') as HTMLInputElement
    assert.equal(seek.max, '65', 'use the actual media duration rather than the task duration')
    await React.act(async () => { seek.value = '12.5'; seek.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    assert.equal(video.currentTime, 12.5)
    const speed = controls.querySelector('[aria-label="Playback speed"]') as HTMLSelectElement
    await React.act(async () => { speed.value = '2'; speed.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
    assert.equal(video.playbackRate, 2)
    assert.equal(dom.window.document.documentElement.scrollTop, 250)
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})

test('read and offscreen notices stay above the picture without changing its reserved layout', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const effect = 'Read the text of role "tabpanel" name="Economy Class": 5 elements'
  const matches = [
    { rect: { x: 10, y: -424, width: 120, height: 40 }, visibility: 'offscreen' },
    { rect: { x: 10, y: 765, width: 120, height: 40 }, visibility: 'offscreen' },
    { rect: { x: -200, y: 10, width: 120, height: 40 }, visibility: 'offscreen' },
    { rect: { x: 1069, y: 10, width: 120, height: 40 }, visibility: 'offscreen' },
    { rect: null, visibility: 'hidden' },
  ]
  const read = { at: 2, kind: 'read', effect, ok: true, viewport: { width: 1024, height: 640 }, read: { total: 5, counted: 5, counts: { offscreen: 4, hidden: 1 }, matches } }
  const click = { at: 3, kind: 'pointer', effect: 'Clicked a result', ok: true, point: { x: 100, y: 100 } }
  const parent = { id: 'root', span_id: 'root', root_span_id: 'root', children: ['child', 'checkpoint', 'message', 'next', 'reasoning'], data: { metrics: { start: 0, end: 10 } } }
  const child = { id: 'child', span_id: 'child', root_span_id: 'root', children: [], data: { span_attributes: { name: 'browser_run', type: 'tool' }, metrics: { start: 1, end: 4 } } }
  const checkpoint = { ...child, id: 'checkpoint', span_id: 'checkpoint', data: { span_attributes: { name: 'tab.checkpoint', type: 'function' }, metrics: { start: 4, end: 4 } } }
  const message = { ...child, id: 'message', span_id: 'message', data: { span_attributes: { name: 'assistant.message', type: 'llm' }, metrics: { start: 5, end: 5.2 } } }
  const next = { ...child, id: 'next', span_id: 'next', data: { span_attributes: { name: 'browser_run', type: 'tool' }, metrics: { start: 7, end: 7.2 } } }
  const reasoning = { ...child, id: 'reasoning', span_id: 'reasoning', data: { span_attributes: { name: 'reasoning', type: 'llm' }, metrics: { start: 9, end: 9.1 } } }
  const trace = { rootSpanId: 'root', selectedSpanId: 'child', spanOrder: ['root', 'child', 'checkpoint', 'message', 'next', 'reasoning'], spans: { root: parent, child, checkpoint, message, next, reasoning }, fetchSpanFields: async () => ({ root: { metadata: { recording: { src: 'data:video/mp4;base64,' }, recording_started_at: 0, recording_duration_s: 10 } }, child: { input: { title: 'Read Economy Class allowances' }, metadata: { review_events: [read, click] } }, next: { input: { title: 'Open the fare details' } } }), update: async () => ({ transactionId: 'unused' }) }
  const Component = replayView.component
  try {
    await React.act(async () => root.render(<Component trace={trace} span={child} />))
    const video = container.querySelector('video')!
    Object.defineProperties(video, { videoWidth: { value: 1024 }, videoHeight: { value: 640 }, clientWidth: { value: 400 }, clientHeight: { value: 250 } })
    await React.act(async () => { video.currentTime = 2.2; video.dispatchEvent(new dom.window.Event('loadedmetadata')); video.dispatchEvent(new dom.window.Event('timeupdate')) })
    const frame = container.querySelector('[data-recording-frame]')!
    const notices = container.querySelector('[aria-label="Page activity"]') as HTMLElement
    assert.ok(notices.nextElementSibling === frame.parentElement, 'notices precede the recording scroll viewport')
    assert.equal(frame.contains(notices), false)
    assert.ok(notices.textContent?.includes(effect))
    assert.match(notices.querySelector('[data-offscreen-notice="above"]')?.textContent ?? '', /↑ 1 match above.*384 px/)
    assert.match(notices.querySelector('[data-offscreen-notice="below"]')?.textContent ?? '', /↓ 1 match below.*125 px/)
    assert.match(notices.querySelector('[data-offscreen-notice="left"]')?.textContent ?? '', /← 1 match to the left.*80 px/)
    assert.match(notices.querySelector('[data-offscreen-notice="right"]')?.textContent ?? '', /→ 1 match to the right.*45 px/)
    assert.match(notices.querySelector('[data-hidden-notice]')?.textContent ?? '', /1 matched but not rendered/)
    assert.equal(notices.style.height, '88px')
    assert.equal(notices.style.overflowY, 'auto')
    for (const notice of notices.querySelectorAll<HTMLElement>('[data-offscreen-notice], [data-hidden-notice]')) {
      assert.equal(notice.style.position, '', 'notices flow below the read description rather than overlapping it')
    }
    assert.equal(frame.querySelector('[data-offscreen-notice], [data-hidden-notice]'), null)
    assert.equal(frame.textContent?.includes(effect), false)
    assert.equal(frame.querySelector('[data-review-highlight]'), null)
    await React.act(async () => { video.currentTime = 3.2; video.dispatchEvent(new dom.window.Event('timeupdate')) })
    assert.equal(notices.querySelector('[data-offscreen-notice]'), null)
    assert.equal(notices.style.height, '88px', 'the recording keeps its position when notices disappear')
    assert.match(notices.textContent ?? '', /Clicked a result/)
    assert.ok(frame.querySelector('[data-review-cursor]'))
    assert.equal(frame.querySelector('[data-review-cursor-label]')?.textContent, 'Read Economy Class allowances', 'the cursor shows the agent-authored action title, not the measured page effect')
    assert.equal(frame.querySelector('[data-offscreen-notice], [data-hidden-notice]'), null, 'detailed read notices remain above the recording')
    await React.act(async () => { video.currentTime = 4.2; video.dispatchEvent(new dom.window.Event('timeupdate')) })
    assert.equal(frame.querySelector('[data-review-cursor-label]')?.textContent, 'Read Economy Class allowances', 'keep the title after the tool ends and its checkpoint arrives')
    for (const [time, label] of [[5.1, 'thinking'], [5.7, 'thinking'], [7.1, 'Open the fare details'], [8.3, 'Open the fare details'], [9.2, 'thinking'], [3.2, 'Read Economy Class allowances']] as const) {
      await React.act(async () => { video.currentTime = time; video.dispatchEvent(new dom.window.Event('timeupdate')) })
      assert.equal(frame.querySelector('[data-review-cursor-label]')?.textContent, label, `label follows tool and assistant entries, including backward seeking at ${time}s`)
    }
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})

test('one verdict click saves once, shows pending feedback, survives stale rerenders, and exposes failures', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const updates: any[] = []
  const pending: Array<{ resolve: (value: any) => void; reject: (error: Error) => void }> = []
  let submissions = 0
  let bubbledClicks = 0
  const parent = { id: 'root-row', span_id: 'root', root_span_id: 'root', children: [], data: { tags: ['existing'], metrics: { start: 0, end: 5 } } }
  const trace = { rootSpanId: 'root', selectedSpanId: 'root', spanOrder: ['root'], spans: { root: parent }, fetchSpanFields: async () => ({ root: { metadata: { human_performance_verdict: 'fail', human_critique: 'Existing note' } } }), update: (update: any) => { updates.push(update); return new Promise<any>((resolve, reject) => pending.push({ resolve, reject })) } }
  const Component = replayView.component
  const render = () => root.render(<form onSubmit={(event) => { event.preventDefault(); submissions++ }} onClick={() => { bubbledClicks++ }}><Component trace={{ ...trace }} span={parent} /></form>)
  const group = () => container.querySelector('[aria-label="Your verdict"]')!
  const button = (label: string) => Array.from(group().querySelectorAll('button')).find((b) => b.textContent === label)!
  const status = () => group().querySelector('[data-verdict-status]')?.textContent ?? ''
  try {
    await React.act(async () => render())
    assert.equal(button('Fail').getAttribute('aria-pressed'), 'true', 'restore the persisted verdict when opening a trace')
    for (const [label, decision, score] of [['Pass', 'pass', 1], ['Fail', 'fail', 0], ['Insufficient evidence', 'insufficient', null]] as const) {
      const count = updates.length
      await React.act(async () => { button(label).click(); button(label).click(); button(label).click() })
      assert.equal(updates.length, count + 1, 'rapid clicks produce exactly one write')
      assert.equal(button(label).getAttribute('aria-pressed'), 'true')
      assert.equal(group().getAttribute('aria-busy'), 'true')
      assert.equal(status(), `Saving ${label}…`)
      assert.ok(Array.from(group().querySelectorAll('button')).every((b) => b.disabled))
      assert.deepEqual(updates[count].target, { spanId: 'root' })
      assert.equal(updates[count].scores.human_performance, score)
      assert.equal(updates[count].metadata.human_performance_verdict, decision)
      assert.equal('human_critique' in updates[count].metadata, false, 'a verdict must not overwrite independently saved notes')
      await React.act(async () => render())
      assert.equal(status(), `Saving ${label}…`, 'a host rerender does not discard the pending choice')
      await React.act(async () => pending[count].resolve({ transactionId: `saved-${count}` }))
      assert.equal(status(), `Saved: ${label}`)
      assert.equal(group().getAttribute('aria-busy'), 'false')
      await React.act(async () => render())
      assert.equal(button(label).getAttribute('aria-pressed'), 'true', 'stale fetched metadata cannot undo a successful local save')
    }
    assert.equal(submissions, 0, 'verdict buttons must not submit a surrounding host form')
    assert.equal(bubbledClicks, 0, 'verdict clicks must not trigger surrounding trace selection')
    const failureIndex = updates.length
    await React.act(async () => button('Pass').click())
    await React.act(async () => pending[failureIndex].reject(new Error('Temporary write failure')))
    assert.match(status(), /Could not save Pass: Temporary write failure/)
    assert.equal(button('Insufficient evidence').getAttribute('aria-pressed'), 'true', 'keep the last confirmed verdict on failure')
    assert.equal(button('Pass').disabled, false)
    await React.act(async () => button('Pass').click())
    await React.act(async () => pending[failureIndex + 1].resolve({ transactionId: 'retry-saved' }))
    assert.equal(status(), 'Saved: Pass')
    assert.equal(button('Pass').getAttribute('aria-pressed'), 'true')

    // A response for a previous trace must not clear a new trace's pending save.
    const oldRequest = updates.length
    await React.act(async () => button('Fail').click())
    const second = { ...parent, id: 'other-row', span_id: 'other', root_span_id: 'other' }
    const secondTrace = { ...trace, rootSpanId: 'other', selectedSpanId: 'other', spanOrder: ['other'], spans: { other: second }, fetchSpanFields: async () => ({ other: { metadata: { human_performance_verdict: 'pass' } } }) }
    await React.act(async () => root.render(<form><Component trace={secondTrace} span={second} /></form>))
    assert.equal(group().getAttribute('aria-busy'), 'false')
    assert.equal(button('Pass').getAttribute('aria-pressed'), 'true')
    await React.act(async () => button('Insufficient evidence').click())
    assert.deepEqual(updates[oldRequest + 1].target, { spanId: 'other' })
    await React.act(async () => pending[oldRequest].resolve({ transactionId: 'old-row-saved' }))
    assert.equal(status(), 'Saving Insufficient evidence…')
    assert.equal(group().getAttribute('aria-busy'), 'true')
    await React.act(async () => pending[oldRequest + 1].resolve({ transactionId: 'new-row-saved' }))
    assert.equal(status(), 'Saved: Insufficient evidence')
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})


test('local review checkpoint screenshots use the media endpoint and reject unrelated relative URLs', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  try {
    const src = '/api/media/checkpoints%2Fproof.png'
    await React.act(async () => root.render(<EvidenceInspector title="Local checkpoint" isCheckpoint data={{ metadata: {
      screenshot: { src }, assertions: [{ ok: true, matcher: 'toContainText', target: 'result' }],
    } }} />))
    assert.equal(container.querySelector('img')?.getAttribute('src'), src)
    for (const bad of ['/api/settings', '//other.test/image.png', 'javascript:alert(1)', '/api/media-other/image.png']) {
      assert.equal(sourceUrl({ src: bad }), undefined)
    }
  } finally { await React.act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous) }
})
