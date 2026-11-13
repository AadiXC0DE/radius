import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { installYouTubePipAdSkip } from '../../src/preload/youtube-pip-ad-skip'

function fixture(url = 'https://www.youtube.com/watch?v=test', inPip = true) {
  const dom = new JSDOM('<div class="html5-video-player ad-showing"><video></video><div class="ad-controls"><button class="ytp-skip-ad-button">Skip</button></div></div>', { url })
  const view = dom.window
  const doc = view.document
  const video = doc.querySelector('video')!
  let pip: Element | null = inPip ? video : null
  Object.defineProperty(doc, 'pictureInPictureElement', { get: () => pip })
  Object.defineProperty(view.HTMLElement.prototype, 'getBoundingClientRect', {
    value() { return { x: 0, y: 0, left: 0, top: 0, right: 80, bottom: 30, width: 80, height: 30 } },
  })
  const actions = new Map<string, (() => void) | null>()
  Object.defineProperty(view.navigator, 'mediaSession', {
    value: { setActionHandler(name: string, handler: (() => void) | null) { actions.set(name, handler) } },
  })
  const install = () => installYouTubePipAdSkip(view as unknown as Window, element => {
    element.click()
    return true
  })
  let dispose = () => {}
  return {
    dom, doc, video, view, actions,
    player: doc.querySelector('.html5-video-player')!,
    button: doc.querySelector('button')!,
    install() { dispose = install() },
    setPip(value: Element | null) {
      pip = value
      doc.dispatchEvent(new view.Event(value ? 'enterpictureinpicture' : 'leavepictureinpicture'))
    },
    close() { dispose(); view.close() },
    enabled() { return typeof actions.get('skipad') === 'function' },
    flush: async () => { await Promise.resolve(); await Promise.resolve() },
  }
}

test('YouTube PiP offers a user-triggered skip without touching other media actions', t => {
  const f = fixture(); t.after(() => f.close())
  const play = () => {}
  f.actions.set('play', play)
  let clicks = 0
  f.button.onclick = () => { clicks++; f.player.classList.remove('ad-showing') }
  f.install()
  assert.equal(f.enabled(), true)
  assert.equal(clicks, 0)
  f.actions.get('skipad')!()
  assert.equal(clicks, 1)
  assert.equal(f.enabled(), false)
  assert.equal(f.actions.get('play'), play)
})

test('without native activation support no nonfunctional skip action is offered', t => {
  const f = fixture(); t.after(() => f.close())
  const dispose = installYouTubePipAdSkip(f.view as unknown as Window)
  t.after(dispose)
  assert.equal(f.actions.size, 0)
})

test('the native action delegates the exact eligible element without DOM click', t => {
  const f = fixture(); t.after(() => f.close())
  const activated: HTMLElement[] = []
  f.button.click = () => { assert.fail('DOM click is untrusted and must not be used') }
  const dispose = installYouTubePipAdSkip(f.view as unknown as Window, element => {
    activated.push(element)
    return true
  })
  t.after(dispose)
  assert.equal(activated.length, 0)
  const action = f.actions.get('skipad')!
  action()
  action()
  assert.deepEqual(activated, [f.button])
})

test('does not register on lookalike hosts, insecure pages, or outside PiP', t => {
  for (const [url, pip] of [
    ['https://www.youtube.com.evil.example/watch', true],
    ['https://example.com/watch', true],
    ['http://www.youtube.com/watch', true],
    ['https://www.youtube.com/watch', false],
  ] as const) {
    const f = fixture(url, pip); t.after(() => f.close())
    f.install()
    assert.equal(f.actions.size, 0)
  }
})

test('only the player containing the PiP video can expose a skip action', async t => {
  const f = fixture(); t.after(() => f.close())
  f.player.classList.remove('ad-showing')
  f.doc.body.insertAdjacentHTML('beforeend', '<div class="html5-video-player ad-showing"><video></video><button class="ytp-skip-ad-button">Skip other ad</button></div>')
  f.install()
  assert.equal(f.enabled(), false)
  f.player.classList.add('ad-showing')
  await f.flush()
  assert.equal(f.enabled(), true)
})

test('hidden, disabled, countdown, and non-ad controls never become skippable', async t => {
  const f = fixture(); t.after(() => f.close())
  f.install()
  const changes: Array<[() => void, () => void]> = [
    [() => { f.button.disabled = true }, () => { f.button.disabled = false }],
    [() => f.button.setAttribute('aria-disabled', 'true'), () => f.button.removeAttribute('aria-disabled')],
    [() => { f.button.hidden = true }, () => { f.button.hidden = false }],
    [() => { f.button.parentElement!.style.display = 'none' }, () => { f.button.parentElement!.style.display = '' }],
    [() => { f.button.style.opacity = '0' }, () => { f.button.style.opacity = '' }],
    [() => { f.button.style.visibility = 'hidden' }, () => { f.button.style.visibility = '' }],
    [() => { f.button.style.pointerEvents = 'none' }, () => { f.button.style.pointerEvents = '' }],
    [() => f.player.classList.remove('ad-showing'), () => f.player.classList.add('ad-showing')],
    [() => { f.button.className = 'ytp-ad-preview-container' }, () => { f.button.className = 'ytp-skip-ad-button' }],
  ]
  for (const [hide, restore] of changes) {
    hide(); await f.flush(); assert.equal(f.enabled(), false)
    restore(); await f.flush(); assert.equal(f.enabled(), true)
  }
})

test('a queued native action revalidates the page and cannot skip a stale ad', t => {
  const f = fixture(); t.after(() => f.close())
  let clicks = 0
  f.button.onclick = () => { clicks++ }
  f.install()
  const action = f.actions.get('skipad')!
  f.button.disabled = true
  action()
  assert.equal(clicks, 0)
  assert.equal(f.enabled(), false)
})

test('YouTube overlay pointer-events do not hide its explicitly clickable skip button', async t => {
  const f = fixture(); t.after(() => f.close())
  // YouTube www-player.css: overlay is pointer-events:none, skip button auto.
  f.button.parentElement!.className = 'ytp-ad-player-overlay-layout'
  f.button.parentElement!.style.pointerEvents = 'none'
  f.button.style.pointerEvents = 'auto'
  let clicks = 0
  f.button.onclick = () => { clicks++ }
  f.install()
  assert.equal(f.enabled(), true)
  f.actions.get('skipad')!()
  assert.equal(clicks, 1)
  const replacement = f.button.cloneNode(true) as HTMLButtonElement
  f.button.replaceWith(replacement)
  replacement.style.pointerEvents = 'none'
  await f.flush()
  assert.equal(f.enabled(), false)
})

test('skip eligibility updates when the site finishes revealing its button', t => {
  const f = fixture(); t.after(() => f.close())
  const original = f.view.getComputedStyle.bind(f.view)
  let revealing = true
  f.view.getComputedStyle = element => {
    const style = original(element)
    if (element === f.button) Object.defineProperty(style, 'opacity', { value: revealing ? '0' : '1' })
    return style
  }
  f.install()
  assert.equal(f.enabled(), false)
  revealing = false
  f.button.dispatchEvent(new f.view.Event('transitionend', { bubbles: true }))
  assert.equal(f.enabled(), true)
})

test('rapid native clicks cannot double-dispatch while the site handles skipping', async t => {
  const f = fixture(); t.after(() => f.close())
  let clicks = 0
  f.button.onclick = () => { clicks++ }
  f.install()
  const action = f.actions.get('skipad')!
  action(); action()
  assert.equal(clicks, 1)
  f.player.setAttribute('style', 'color: white')
  await f.flush()
  assert.equal(f.enabled(), false)
  const replacement = f.button.cloneNode(true)
  f.button.replaceWith(replacement)
  await f.flush()
  assert.equal(f.enabled(), true)
})

test('enter/leave PiP and SPA replacement update eligibility without polling', async t => {
  const f = fixture('https://www.youtube.com/watch', false); t.after(() => f.close())
  f.install()
  f.setPip(f.video)
  assert.equal(f.enabled(), true)
  f.setPip(null)
  assert.equal(f.enabled(), false)
  f.player.classList.remove('ad-showing')
  f.setPip(f.video)
  assert.equal(f.enabled(), false)
  f.player.classList.add('ad-showing')
  await f.flush()
  assert.equal(f.enabled(), true)
  f.view.dispatchEvent(new f.view.Event('pagehide'))
  assert.equal(f.enabled(), false)
  f.view.dispatchEvent(new f.view.Event('resize'))
  assert.equal(f.enabled(), false)
  f.view.dispatchEvent(new f.view.Event('pageshow'))
  assert.equal(f.enabled(), true)
})

test('older runtimes without skipad support do not break page playback', t => {
  const f = fixture(); t.after(() => f.close())
  f.view.navigator.mediaSession.setActionHandler = () => { throw new TypeError('unsupported action') }
  assert.doesNotThrow(() => f.install())
  assert.equal(f.enabled(), false)
})
