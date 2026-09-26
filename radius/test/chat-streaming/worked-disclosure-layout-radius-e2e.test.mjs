/* global process, document, performance, requestAnimationFrame, window, Buffer */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { URL } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
import WebSocket from 'ws'
import sharp from 'sharp'

// Run against an isolated Radius instance with radius://chat/?benchmark=render
// open. No account or model requests are needed. For example:
// RADIUS_CHAT_LAYOUT_CDP_PORT=9348 node --test radius/test/chat-streaming/worked-disclosure-layout-radius-e2e.test.mjs
// This must use real browser layout: jsdom cannot reproduce fractional drawer
// heights interacting with the virtual row reservation and native scrolling.
const port = process.env.RADIUS_CHAT_LAYOUT_CDP_PORT

async function connect() {
  const response = await globalThis.fetch(`http://127.0.0.1:${port}/json/list`)
  const targets = await response.json()
  const target = targets.find(({ url }) => url.startsWith('radius://chat/')
    && new URL(url).searchParams.get('benchmark') === 'render')
  assert.ok(target, 'Open the render benchmark in the isolated test instance first')
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  const pending = new Map()
  let frames = []
  let nextId = 0
  socket.on('message', (data) => {
    const message = JSON.parse(String(data))
    if (message.method === 'Page.screencastFrame') {
      frames.push(Buffer.from(message.params.data, 'base64'))
      socket.send(JSON.stringify({ id: ++nextId, method: 'Page.screencastFrameAck',
        params: { sessionId: message.params.sessionId } }))
      return
    }
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  })
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return {
    close: () => socket.close(),
    async startCapture() {
      frames = []
      await call('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    },
    async stopCapture() {
      await call('Page.stopScreencast')
      return frames
    },
    async evaluate(expression) {
      const id = ++nextId
      const result = await Promise.race([
        new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject })
          socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: {
            expression, awaitPromise: true, returnByValue: true, userGesture: true,
          } }))
        }),
        delay(10_000, null, { ref: false }).then(() => { throw new Error('Layout probe timed out') }),
      ])
      assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails))
      return result.result.value
    },
  }
}

// Serialized into the benchmark renderer; keep all browser dependencies local.
async function captureDisclosure(toggle = true) {
  const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]')
  const disclosure = [...document.querySelectorAll('[data-streaming-style-part="worked-disclosure"]')].at(-1)
  const text = disclosure.parentElement.nextElementSibling
  const button = disclosure.querySelector('button')
  const row = disclosure.closest('[data-chat-virtual-row]')
  const listItems = [...text.querySelectorAll('li')]
  const samples = []
  const started = performance.now()
  const sample = () => {
    const body = disclosure.querySelector('[data-streaming-style-part="worked-disclosure-body"]')
    samples.push({
      t: performance.now() - started,
      header: button.getBoundingClientRect().top,
      text: text.getBoundingClientRect().top,
      drawer: body?.getBoundingClientRect().height ?? 0,
      scroll: scroll.scrollTop,
      reserved: row.getBoundingClientRect().height,
      listTops: listItems.map((item) => item.getBoundingClientRect().top),
    })
  }
  sample()
  if (toggle) button.click()
  await new Promise((resolve) => {
    const frame = () => {
      sample()
      if (performance.now() - started < 800) requestAnimationFrame(frame)
      else resolve()
    }
    requestAnimationFrame(frame)
  })
  const title = button.querySelector('[data-streaming-style-part="worked-disclosure-title"]').getBoundingClientRect()
  const bullet = listItems.at(-1)?.getBoundingClientRect()
  return {
    samples,
    open: button.getAttribute('aria-expanded') === 'true',
    viewportWidth: window.innerWidth,
    titleRect: { x: title.left, y: title.top, width: title.width, height: title.height },
    bulletRect: bullet ? { x: bullet.left - 24, y: bullet.top, width: 320, height: bullet.height } : null,
  }
}

const spread = (values) => Math.max(...values) - Math.min(...values)
const tolerance = 1 / 32 // Two Chromium layout units; far below the ~1px regression.

async function assertFixedPixels(frames, rect, viewportWidth, message, compareInkMask = false) {
  assert.ok(frames.length >= 4, 'Capture rendered animation frames')
  const pixels = []
  for (const frame of frames) {
    const metadata = await sharp(frame).metadata()
    const scale = metadata.width / viewportWidth
    let crop = sharp(frame).extract({
      left: Math.floor(rect.x * scale), top: Math.floor(rect.y * scale),
      width: Math.floor(rect.width * scale), height: Math.floor(rect.height * scale),
    })
    // Native list markers can change only their antialiased edge shades when
    // an animation starts. Compare the ink silhouette for this case, together
    // with subpixel DOM positions, so a one-pixel displacement still fails.
    if (compareInkMask) crop = crop.threshold(128)
    pixels.push(await crop.raw().toBuffer())
  }
  if (process.env.RADIUS_CHAT_LAYOUT_ARTIFACT_DIR && !pixels.every((pixel) => pixel.equals(pixels[0]))) {
    const directory = process.env.RADIUS_CHAT_LAYOUT_ARTIFACT_DIR
    await mkdir(directory, { recursive: true })
    await writeFile(`${directory}/rect.json`, JSON.stringify({ rect, viewportWidth }))
    await Promise.all(frames.map((frame, i) => writeFile(`${directory}/frame-${i}.png`, frame)))
  }
  assert.ok(pixels.every((pixel) => pixel.equals(pixels[0])), message)
}

test('Worked disclosure preserves text geometry during animation', {
  skip: !port && 'Set RADIUS_CHAT_LAYOUT_CDP_PORT to an isolated Radius benchmark',
  timeout: 30_000,
}, async (t) => {
  const client = await connect()
  let previous
  t.after(async () => {
    try {
      if (previous) {
        await client.evaluate(`window.__radiusChatRenderBenchmark.setConfig(${JSON.stringify(previous.config)})`)
        if (previous.running) await client.evaluate('window.__radiusChatRenderBenchmark.start()')
      }
    } finally {
      client.close()
    }
  })
  assert.equal(await client.evaluate(`(async () => {
    const deadline = performance.now() + 5000;
    while (!window.__radiusChatRenderBenchmark && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return !!window.__radiusChatRenderBenchmark;
  })()`), true)
  previous = await client.evaluate(`(() => {
    const b = window.__radiusChatRenderBenchmark;
    const snapshot = b.snapshot();
    b.stop();
    return { config: snapshot.config, running: snapshot.running };
  })()`)
  await client.evaluate(`(async () => {
    const b = window.__radiusChatRenderBenchmark;
    b.setConfig({ pageCount: 1, visiblePageCount: 1, turnsPerPage: 3,
      assistantTargetChars: 120, toolsPerTurn: 1, streamingPageCount: 0,
      includeToolWork: true, includeErrors: false, deferHistoricalAgentContent: false });
    await b.settle(20);
    const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
    scroll.scrollTop = scroll.scrollHeight;
    scroll.dispatchEvent(new Event('scroll'));
    await b.settle(20);
    const button = [...document.querySelectorAll('[data-streaming-style-part="worked-disclosure-button"]')].at(-1);
    if (button.getAttribute('aria-expanded') === 'true') {
      button.click();
      await new Promise(resolve => setTimeout(resolve, 800));
    }
  })()`)

  for (const mode of ['bottom', 'reading', 'short', 'bullets-bottom', 'bullets-reading']) {
    const followsBottom = mode === 'bottom' || mode === 'bullets-bottom'
    if (mode === 'bullets-bottom') {
      // Rich markdown has fractional line heights and a taller reservation.
      // The old short-text fixture missed one-pixel updates near animation end.
      await client.evaluate(`(async () => {
        const b = window.__radiusChatRenderBenchmark;
        b.setConfig({ turnsPerPage: 3, assistantTargetChars: 700 });
        await b.settle(30);
        const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
        scroll.scrollTop = scroll.scrollHeight;
        scroll.dispatchEvent(new Event('scroll'));
        await b.settle(30);
      })()`)
    } else if (mode === 'reading' || mode === 'bullets-reading') {
      await client.evaluate(`(async () => {
        const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
        scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
        scroll.scrollTop -= 120;
        await window.__radiusChatRenderBenchmark.settle(20);
      })()`)
    } else if (mode === 'short') {
      // Keep bottom-follow enabled when shrinking to a non-scrollable transcript.
      // Merely inheriting the scroll-away state would miss an alignment regression.
      await client.evaluate(`(async () => {
        const b = window.__radiusChatRenderBenchmark;
        const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
        scroll.scrollTop = scroll.scrollHeight;
        scroll.dispatchEvent(new Event('scroll'));
        await b.settle(20);
        b.setConfig({ turnsPerPage: 1 });
        await b.settle(20);
      })()`)
    }
    for (const open of [true, false]) {
      await t.test(`${mode}: ${open ? 'opening' : 'closing'}`, async () => {
        if (mode === 'short') await client.startCapture()
        const result = await client.evaluate(`(${captureDisclosure.toString()})()`)
        const frames = mode === 'short' ? await client.stopCapture() : []
        const { samples } = result
        assert.equal(result.open, open)
        assert.ok(spread(samples.map((s) => s.drawer)) > 20, 'The disclosure must actually animate')
        assert.ok(samples.filter((s) => Math.abs(s.drawer - Math.round(s.drawer)) > .01).length >= 4,
          'Capture enough fractional animation frames to detect rounding jitter')
        const residual = samples.map((s) => s.text - s.drawer)
        const range = spread(residual)
        t.diagnostic(`${mode} ${open ? 'open' : 'close'}: text residual ${range} CSS px`)
        const headerRange = spread(samples.map((s) => s.header))
        if (headerRange > tolerance) {
          t.diagnostic(JSON.stringify(samples.filter((s, i) => i === 0 || s.header !== samples[i - 1].header)))
        }
        assert.ok(headerRange <= tolerance,
          `A manual toggle must preserve the clicked header position (range ${headerRange}px)`)
        const lastMovement = samples.filter((s, i) => i > 0 && Math.abs(s.drawer - samples[i - 1].drawer) > .01).at(-1)?.t
        assert.ok(lastMovement < (open ? 300 : 230), `Disclosure took ${lastMovement}ms to settle`)
        if (!followsBottom) {
          assert.ok(spread(samples.map((s) => s.scroll)) <= tolerance, 'Leave the reader scroll position alone')
          if (mode === 'short') assert.equal(samples[0].scroll, 0)
        }
        assert.ok(range <= tolerance, `Text geometry changed by ${range} CSS px during ${mode} animation`)
        if (mode.startsWith('bullets-')) {
          assert.ok(samples[0].listTops.length >= 3, 'Exercise a real bulleted answer')
          for (let index = 0; index < samples[0].listTops.length; index += 1) {
            const listRange = spread(samples.map((sample) => (
              sample.listTops[index] - sample.drawer
            )))
            assert.ok(listRange <= tolerance, `Bullet ${index} moved by ${listRange} CSS px`)
          }
        }
        if (mode === 'short') {
          // Verify the clicked label's painted pixels as well as its rAF
          // rectangles; those can hide a pre-paint scroll correction race.
          await assertFixedPixels(frames, result.titleRect, result.viewportWidth,
            'The painted disclosure label must stay fixed during a manual toggle')
        }
        if (mode === 'bullets-bottom' && !open) {
          const gap = await client.evaluate(`(async () => {
            const b = window.__radiusChatRenderBenchmark;
            const measurement = [...document.querySelectorAll('[data-chat-virtual-row-measurement]')].at(-1);
            const extra = document.createElement('div');
            extra.style.height = '120px';
            measurement.append(extra);
            await b.settle(10);
            const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
            const gap = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
            extra.remove();
            await b.settle(10);
            return gap;
          })()`)
          assert.ok(gap <= 1, 'Collapsing back to the bottom must resume following later output')
        }
      })
    }
  }

  await t.test('rapid reversals preserve expanded work rows in a long history', async () => {
    const result = await client.evaluate(`(async () => {
      const b = window.__radiusChatRenderBenchmark;
      b.setConfig({ turnsPerPage: 61, toolsPerTurn: 8, streamingPageCount: 0 });
      await b.settle(10);
      const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
      scroll.scrollTop = scroll.scrollHeight;
      scroll.dispatchEvent(new Event('scroll'));
      await b.settle(10);
      const disclosure = [...document.querySelectorAll('[data-streaming-style-part="worked-disclosure"]')].at(-1);
      const button = disclosure.querySelector('button');
      if (button.getAttribute('aria-expanded') !== 'true') button.click();
      await new Promise(resolve => setTimeout(resolve, 350));
      const nested = disclosure.querySelector('[data-streaming-style-part="interleaved-button"]');
      if (nested.getAttribute('aria-expanded') !== 'true') nested.click();
      await new Promise(resolve => setTimeout(resolve, 350));
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
      scroll.scrollTop += button.getBoundingClientRect().top - 200;
      scroll.dispatchEvent(new Event('scroll'));
      await new Promise(resolve => setTimeout(resolve, 150));
      const rows = [...disclosure.querySelectorAll('[data-streaming-style-part="interleaved-detail-row"]')];
      const samples = [];
      let running = true;
      const sample = () => {
        samples.push({ t: performance.now(), header: button.getBoundingClientRect().top,
          rows: rows.filter(row => row.isConnected).map(row => row.getBoundingClientRect().top) });
        if (running) requestAnimationFrame(sample);
      };
      sample();
      for (let i = 0; i < 4; i++) {
        button.click();
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      await new Promise(resolve => setTimeout(resolve, 400));
      running = false;
      return { samples, open: button.getAttribute('aria-expanded'), rowCount: rows.length };
    })()`)
    assert.equal(result.open, 'true')
    assert.ok(result.rowCount >= 5, 'Exercise an expanded log, not just its collapsed summary')
    assert.ok(spread(result.samples.map(s => s.header)) <= tolerance, 'Keep the toggled header fixed')
    for (let index = 0; index < result.rowCount; index++) {
      assert.ok(result.samples.every(s => s.rows.length === result.rowCount), 'Keep work rows mounted during reversal')
      assert.ok(spread(result.samples.map(s => s.rows[index])) <= tolerance, 'Keep revealed work rows fixed')
    }
    const gaps = result.samples.slice(1).map((s, i) => s.t - result.samples[i].t).sort((a, b) => a - b)
    t.diagnostic(`Expanded work reversal: frame gap p95=${gaps[Math.floor(gaps.length * .95)].toFixed(1)}ms, max=${Math.max(...gaps).toFixed(1)}ms`)
  })

  await t.test('automatic completion preserves the bulleted answer at the bottom', async () => {
    await client.evaluate(`(async () => {
      const b = window.__radiusChatRenderBenchmark;
      b.setConfig({ turnsPerPage: 3, assistantTargetChars: 700, toolsPerTurn: 8,
        streamingPageCount: 1, charsPerTick: 1000, loopStream: false, streamHz: 1 });
      b.start();
      await new Promise(resolve => setTimeout(resolve, 400));
      const scroll = document.querySelector('[data-streaming-style-part="chat-scroll-container"]');
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
      scroll.scrollTop = scroll.scrollHeight;
      scroll.dispatchEvent(new Event('scroll'));
      await new Promise(resolve => setTimeout(resolve, 200));
      b.stop();
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    })()`)
    await client.startCapture()
    const result = await client.evaluate(`(${captureDisclosure.toString()})(false)`)
    const frames = await client.stopCapture()
    assert.equal(result.open, false)
    assert.ok(spread(result.samples.map(s => s.drawer)) > 5, 'Capture the actual automatic collapse')
    assert.ok(spread(result.samples.map(s => s.text)) <= tolerance, 'Keep the final answer stationary')
    await assertFixedPixels(frames, result.bulletRect, result.viewportWidth,
      'The painted bullet and text must stay fixed during automatic completion', true)
  })
})
