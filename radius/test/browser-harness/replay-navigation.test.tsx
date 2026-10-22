import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { JSDOM } from 'jsdom'
import replayView from '../../../tools/agent-harness/braintrust-custom-views/eval-replay.trace-view.tsx'

test('replay shortcuts stop at boundaries without rewinding, stay local after nested reads, and follow filtered steps', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true })
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const makeSpan = (id: string, type: string, start: number, parents: string[]) => ({ id, span_id: id, root_span_id: 'root', span_parents: parents, children: [], data: { span_attributes: { name: type === 'llm' ? 'assistant.message' : 'browser_run', type }, metrics: { start, end: start + 1 } } })
  const parent = { ...makeSpan('root', 'task', 0, []), data: { metrics: { start: 0, end: 60 } } }
  const first = makeSpan('first', 'tool', 10, ['root'])
  const nested = makeSpan('nested', 'tool', 20, ['first'])
  nested.data.span_attributes.name = 'tab.checkpoint'
  const last = makeSpan('last', 'llm', 30, ['root'])
  const trace = {
    rootSpanId: 'root', selectedSpanId: 'last', spanOrder: ['root', 'first', 'nested', 'last'],
    spans: { root: parent, first, nested, last },
    fetchSpanFields: async () => ({
      root: { metadata: { recording: { src: 'data:video/mp4;base64,' }, recording_started_at: 0, recording_duration_s: 60, recording_geometry: { version: 1, width: 512, height: 320, segments: [{ at: 0, viewport: null, content: { x: 0, y: 0, width: 210, height: 320 } }] } } },
      first: { input: { title: 'Find rentals' }, output: JSON.stringify({ result: 'Eligibility\nYou need 10 qualifying years.' }), metadata: { screenshot: { src: '/api/media/saved-proof' } } },
      nested: { input: { title: 'Verify rentals' }, metadata: { review_events: [{ at: 21, kind: 'read', effect: 'Read the nested result', ok: true }] } },
      last: { output: 'The results page remains open.' },
    }),
    update: async () => ({ transactionId: 'unused' }),
  }
  const hostSelections: string[] = []
  const Component = replayView.component
  const render = () => root.render(<Component trace={{ ...trace }} span={parent} selectSpan={(id) => hostSelections.push(id)} />)
  const selected = () => container.querySelector('[data-inspected-step="true"]')?.getAttribute('data-step-span')
  const key = (value: string, target: EventTarget = dom.window, extra: KeyboardEventInit = {}) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...extra }))
  const row = (id: string) => container.querySelector(`[data-step-span="${id}"]`) as HTMLElement
  const inputValue = async (input: HTMLInputElement, value: string) => {
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  try {
    await React.act(async () => render())
    const video = container.querySelector('video')!
    Object.defineProperties(video, { videoWidth: { value: 512 }, videoHeight: { value: 320 } })
    await React.act(async () => video.dispatchEvent(new dom.window.Event('loadedmetadata')))
    const surface = container.querySelector<HTMLElement>('[data-recording-surface]')!
    assert.ok(Math.abs(parseFloat(surface.style.width) - 512 / 210 * 100) < 0.001, 'narrow GOV.UK recording fills the width without stretching')
    assert.equal(container.querySelector<HTMLElement>('[data-recording-frame]')!.style.aspectRatio, '210 / 320')
    assert.equal(container.querySelector<HTMLElement>('[data-recording-scroll]')!.style.overflow, 'auto', 'all tall content remains reachable')
    const framing = container.querySelector<HTMLSelectElement>('[aria-label="Recording framing"]')!
    await React.act(async () => { framing.value = 'full'; framing.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
    assert.equal(surface.style.position, 'relative', 'full recording restores original framing')
    await React.act(async () => { framing.value = 'content'; framing.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
    assert.equal(video.currentTime, 0, 'changing framing preserves playback position')
    assert.equal(selected(), undefined, 'opening at zero must not select the final checkpoint')
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'first', 'first F visits the first step, not the step after the final checkpoint')
    assert.equal(video.currentTime, 10)
    const sourceButton = (text: string) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Review source"] button')].find(b => b.textContent === text)!
    await React.act(async () => sourceButton('Step screenshot').click())
    assert.equal(container.querySelector('[aria-label="Selected step capture"] img')?.getAttribute('src'), '/api/media/saved-proof')
    await React.act(async () => sourceButton('Returned text').click())
    assert.match(container.querySelector('[aria-label="Selected step capture"] pre')!.textContent!, /Eligibility\nYou need 10 qualifying years/)
    await React.act(async () => { key('f') })
    assert.match(container.querySelector('[aria-label="Selected step capture"]')!.textContent!, /tab.checkpoint/, 'step capture follows keyboard navigation')
    await React.act(async () => sourceButton('Step screenshot').click())
    assert.equal(container.querySelector('[aria-label="Selected step capture"] img'), null, 'never show the previous step screenshot as current')
    await React.act(async () => { key('d'); sourceButton('Recording').click() })
    assert.equal(video.currentTime, 10, 'switching review source preserves the selected playback time')
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'nested', 'the intermediate checkpoint remains reachable')
    assert.equal(video.currentTime, 20)
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'last')
    assert.match(container.querySelector('[data-step-position]')!.textContent!, /Step 3 of 3.*stops at the ends/)
    const scrubber = container.querySelector<HTMLInputElement>('[aria-label="Recording position"]')!
    await inputValue(scrubber, '0')
    assert.equal(selected(), undefined, 'scrubbing to zero clears the late inspection')
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'first', 'F after rewinding starts from the playhead')
    await inputValue(scrubber, '15')
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'nested', 'F after scrubbing advances from the step at that time')
    video.currentTime = 11
    await React.act(async () => {
      video.dispatchEvent(new dom.window.Event('play'))
      video.dispatchEvent(new dom.window.Event('timeupdate'))
    })
    assert.equal(selected(), 'first', 'playback follows time rather than a pinned checkpoint')
    await React.act(async () => { key('f'); key('f') })
    const steps = container.querySelector('[aria-label="Trace steps"]') as HTMLElement
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect
    Object.defineProperty(steps, 'clientHeight', { value: 100 })
    steps.getBoundingClientRect = () => rect(100, 100)
    for (const [i, id] of ['first', 'nested', 'last'].entries()) row(id).getBoundingClientRect = () => rect(100 + i * 100 - steps.scrollTop, 100)
    steps.scrollTop = 200
    dom.window.document.documentElement.scrollTop = 250
    dom.window.HTMLElement.prototype.scrollIntoView = () => { throw new Error('Must not scroll ancestors') }

    video.currentTime = 35
    await React.act(async () => { assert.equal(key('f'), false); key('f'); key('f', dom.window, { repeat: true }) })
    assert.equal(selected(), 'last')
    assert.equal(video.currentTime, 35, 'repeated forward presses at the end do not rewind playback')
    await React.act(async () => { key('d'); key('d'); key('d') })
    assert.equal(selected(), 'first', 'rapid backwards presses stop at the first step')
    assert.equal(video.currentTime, 10)
    assert.equal(steps.scrollTop, 0)
    video.currentTime = 12
    await React.act(async () => { key('d'); key('d', dom.window, { repeat: true }) })
    assert.equal(video.currentTime, 12, 'backwards boundary presses do not restart the first step')
    await React.act(async () => { key('f'); key('f'); key('f'); key('f') })
    assert.equal(selected(), 'last', 'rapid forwards presses stop at the final step')
    assert.equal(video.currentTime, 30)
    assert.match(container.querySelector('[data-step-position]')!.textContent!, /D previous · F next/)
    for (const outerKey of ['j', 'k']) {
      await React.act(async () => { assert.equal(key(outerKey), true, 'outer trace keys are not consumed') })
      assert.equal(selected(), 'last', 'J/K no longer move through replay steps')
      assert.equal(video.currentTime, 30)
    }
    await React.act(async () => { key('d') })
    assert.equal(selected(), 'nested')
    await React.act(async () => row('nested').querySelector<HTMLElement>('[data-current-event]')!.click())
    assert.equal(video.currentTime, 21)
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'last', 'continue after clicking a nested page read')
    await React.act(async () => render())
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'last', 'host rerenders preserve the final boundary')
    assert.deepEqual(hostSelections, [], 'local steps must not navigate Braintrust to child spans')
    assert.equal(dom.window.document.documentElement.scrollTop, 250)

    const search = container.querySelector<HTMLInputElement>('[aria-label="Search steps"]')!
    await inputValue(search, 'rentals')
    assert.equal(container.querySelectorAll('[data-step-span]').length, 2)
    await React.act(async () => { key('f') })
    assert.equal(selected(), 'first', 'start at the first match when the selection is filtered out')
    await React.act(async () => { key('f'); key('f'); key('f') })
    assert.equal(selected(), 'nested', 'stop at the last search match without selecting hidden rows')
    video.currentTime = 23
    await React.act(async () => { key('f') })
    assert.equal(video.currentTime, 23, 'filtered boundary does not rewind playback')
    await React.act(async () => { key('d') })
    for (const target of [search, container.querySelector('textarea')!]) {
      await React.act(async () => { key('f', target) })
      assert.equal(selected(), 'first', 'typing in a field is not step navigation')
    }
    for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }]) {
      await React.act(async () => { assert.equal(key('f', dom.window, extra), true) })
      assert.equal(selected(), 'first', 'modified keys and IME composition do not navigate')
    }
    const consumed = new dom.window.KeyboardEvent('keydown', { key: 'f', cancelable: true })
    consumed.preventDefault()
    await React.act(async () => { dom.window.dispatchEvent(consumed) })
    assert.equal(selected(), 'first', 'another control can consume the key first')
    await inputValue(search, 'no matching steps')
    let handled = false
    await React.act(async () => { handled = !key('f') })
    assert.equal(handled, false, 'an empty list does not consume the shortcut')

    const other = { ...parent, id: 'other', span_id: 'other', root_span_id: 'other' }
    await React.act(async () => root.render(<Component trace={{ ...trace, rootSpanId: 'other', selectedSpanId: 'other', spanOrder: ['other'], spans: { other }, fetchSpanFields: async () => ({}) }} span={other} />))
    await React.act(async () => { key('f') })
    assert.equal(selected(), undefined, 'changing tasks clears the previous inspection')
    assert.deepEqual(hostSelections, [])
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous)
  }
})
