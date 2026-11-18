import test from 'node:test'
import assert from 'node:assert/strict'

import { findCaptchaWidgetFrames, locateCaptchaWidget } from '../../src/main/features/browser-harness/user-runtime/captcha-locate.ts'
import { createCaptchaFacade } from '../../src/main/features/browser-harness/user-runtime/facades/captcha.ts'

const el = (nodeName: string, extra: Record<string, unknown> = {}) => ({ nodeName, nodeType: 1, ...extra })
const iframe = (backendNodeId: number, src: string) => el('IFRAME', { backendNodeId, attributes: ['title', 'Widget', 'src', src] })
const TURNSTILE = 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/abc/0x4AAAA/auto/fbE/normal/auto/'
const ANCHOR = 'https://www.google.com/recaptcha/api2/anchor?ar=1&k=6Lc'
const BFRAME = 'https://www.google.com/recaptcha/api2/bframe?hl=en&k=6Lc'
const HCAPTCHA = 'https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=checkbox&id=0x'

// A SourceForge-style Cloudflare page: the widget frame is the only child of a
// closed shadow root, so page script and the accessibility tree cannot see it.
const cloudflarePage = el('#document', { children: [el('HTML', { children: [el('BODY', { children: [
  el('DIV', { attributes: ['class', 'main-wrapper'], children: [
    el('DIV', { attributes: ['id', 'cf-widget'], shadowRoots: [{ nodeName: '#document-fragment', shadowRootType: 'closed', children: [iframe(41, TURNSTILE)] }] }),
  ] }),
] })] })] })

test('the widget frame is found inside a closed shadow root, a frame document and template content', () => {
  assert.deepEqual(findCaptchaWidgetFrames(cloudflarePage), [{ kind: 'turnstile', backendNodeId: 41, src: TURNSTILE }])
  const nested = el('#document', { children: [
    el('IFRAME', { backendNodeId: 5, attributes: ['src', 'https://example.com/embed'], contentDocument: el('#document', { children: [iframe(6, HCAPTCHA)] }) }),
    el('TEMPLATE', { templateContent: { nodeName: '#document-fragment', children: [iframe(7, ANCHOR)] } }),
  ] })
  assert.deepEqual(findCaptchaWidgetFrames(nested).map((frame) => [frame.kind, frame.backendNodeId]), [['hcaptcha', 6], ['recaptcha', 7]])
})

test('ordinary frames and the challenge frame that opens after the checkbox are not widgets', () => {
  const page = el('#document', { children: [iframe(1, 'https://www.youtube.com/embed/x'), iframe(2, BFRAME), iframe(3, 'https://evil.example/?u=https://challenges.cloudflare.com/'), el('IFRAME', { backendNodeId: 4 })] })
  assert.deepEqual(findCaptchaWidgetFrames(page), [])
  assert.deepEqual(findCaptchaWidgetFrames(null), [])
})

// `scrolled` gives the box a frame has after DOM.scrollIntoViewIfNeeded.
function fakeCdp(root: unknown, boxes: Record<number, number[] | null>, scrolled: Record<number, number[]> = {}, viewport: { clientWidth: number; clientHeight: number } | null = { clientWidth: 1024, clientHeight: 768 }) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = []
  const current = { ...boxes }
  const send = async (method: string, params?: Record<string, unknown>) => {
    calls.push([method, params])
    if (method === 'DOM.getDocument') return { root }
    if (method === 'Page.getLayoutMetrics') {
      if (!viewport) throw new Error('Page.getLayoutMetrics unavailable')
      return { cssVisualViewport: viewport }
    }
    const id = Number(params?.backendNodeId)
    if (method === 'DOM.scrollIntoViewIfNeeded') {
      if (scrolled[id]) current[id] = scrolled[id]
      return {}
    }
    const content = current[id]
    if (!content) throw new Error('Could not compute box model.')
    return { model: { content, border: content } }
  }
  return { send, calls }
}
const quad = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y + h, x, y + h]

test('locate asks for a pierced document and returns the widget box in viewport pixels', async () => {
  const { send, calls } = fakeCdp(cloudflarePage, { 41: quad(106, 310, 300, 65) })
  assert.deepEqual(await locateCaptchaWidget(send), { kind: 'turnstile', bounds: { x: 106, y: 310, width: 300, height: 65 } })
  assert.deepEqual(calls[0], ['DOM.getDocument', { depth: -1, pierce: true }])
  assert.deepEqual(calls.at(-1), ['DOM.getBoxModel', { backendNodeId: 41 }])
  assert.equal(calls.some(([method]) => method === 'DOM.scrollIntoViewIfNeeded'), false)
})

test('a widget on screen wins over an earlier one that is off screen', async () => {
  const page = el('#document', { children: [iframe(1, ANCHOR), iframe(2, TURNSTILE)] })
  const { send, calls } = fakeCdp(page, { 1: quad(20, 2400, 304, 78), 2: quad(106, 310, 300, 65) })
  assert.deepEqual(await locateCaptchaWidget(send), { kind: 'turnstile', bounds: { x: 106, y: 310, width: 300, height: 65 } })
  assert.equal(calls.some(([method]) => method === 'DOM.scrollIntoViewIfNeeded'), false)
})

test('a widget below the fold is scrolled into view and measured again before it is returned', async () => {
  const page = el('#document', { children: [iframe(1, ANCHOR)] })
  const { send, calls } = fakeCdp(page, { 1: quad(20, 2400, 304, 78) }, { 1: quad(20, 345, 304, 78) })
  assert.deepEqual(await locateCaptchaWidget(send), { kind: 'recaptcha', bounds: { x: 20, y: 345, width: 304, height: 78 } })
  assert.deepEqual(calls.filter(([method]) => method === 'DOM.scrollIntoViewIfNeeded'), [['DOM.scrollIntoViewIfNeeded', { backendNodeId: 1 }]])
})

test('a widget that stays off screen is not returned, and an unknown viewport is not held against it', async () => {
  const page = el('#document', { children: [iframe(1, ANCHOR)] })
  assert.equal(await locateCaptchaWidget(fakeCdp(page, { 1: quad(20, -9999, 304, 78) }).send), null)
  assert.deepEqual(await locateCaptchaWidget(fakeCdp(page, { 1: quad(20, 2400, 304, 78) }, {}, null).send), { kind: 'recaptcha', bounds: { x: 20, y: 2400, width: 304, height: 78 } })
})

test('a hidden or unrendered widget frame is skipped in favour of one that is laid out', async () => {
  const page = el('#document', { children: [iframe(1, ANCHOR), iframe(2, ANCHOR), iframe(3, HCAPTCHA)] })
  const { send } = fakeCdp(page, { 1: null, 2: quad(0, 0, 0, 0), 3: quad(20, 400, 303, 78) })
  assert.deepEqual(await locateCaptchaWidget(send), { kind: 'hcaptcha', bounds: { x: 20, y: 400, width: 303, height: 78 } })
  assert.equal(await locateCaptchaWidget(fakeCdp(el('#document', { children: [] }), {}).send), null)
})

function facade(locateWidget: () => Promise<{ kind: 'turnstile'; bounds: { x: number; y: number; width: number; height: number } } | null>) {
  return createCaptchaFacade({
    wc: {} as never,
    getObservation: async () => ({}),
    captureScreenshot: async () => ({}),
    locateWidget,
  }) as { locate: (...args: unknown[]) => Promise<unknown>; click: (...args: unknown[]) => Promise<unknown> }
}

test('captcha.locate returns the widget, or null when there is none or the lookup fails', async () => {
  const widget = { kind: 'turnstile' as const, bounds: { x: 106, y: 310, width: 300, height: 65 } }
  assert.deepEqual(await facade(async () => widget).locate(), widget)
  assert.deepEqual(await facade(async () => widget).locate({ fake: 'page' }), widget)
  assert.equal(await facade(async () => null).locate(), null)
  assert.equal(await facade(async () => { throw new Error('debugger detached') }).locate(), null)
})

test('captcha.click without bounds says what to do when no widget frame exists', async () => {
  await assert.rejects(facade(async () => null).click(), /found no Turnstile, reCAPTCHA or hCaptcha checkbox frame.*take a screenshot/s)
  await assert.rejects(facade(async () => null).click({ fake: 'page' }), /found no Turnstile/)
  await assert.rejects(facade(async () => { throw new Error('captcha.locate timed out after 4000ms') }).click(), /could not look for the checkbox widget \(captcha\.locate timed out after 4000ms\).*take a screenshot/s)
  await assert.rejects(facade(async () => null).click({ x: 1, y: 2 }), /expects bounds = \{ x, y, width, height \}/)
})
