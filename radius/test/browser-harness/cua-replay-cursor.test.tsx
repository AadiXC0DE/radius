import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { cuaComet, cuaCursorPlan, sampleCuaCursor } from '../../../tools/agent-harness/braintrust-custom-views/cua-cursor-plan';
import { renderFrame } from '../../../tools/agent-harness/braintrust-custom-views/vendor/cua-motion/render.js';
import { CuaReplayCursor } from '../../../tools/agent-harness/braintrust-custom-views/cua-replay-cursor';
import { ModelLatency } from '../../../tools/agent-harness/braintrust-custom-views/model-latency';
import { SLOW_TTFT_MS } from '../../../tools/agent-harness/src/run-metrics.mjs';

test('the shipped motion library is byte-identical to the pinned upstream files', () => {
  const base = new URL('../../../tools/agent-harness/braintrust-custom-views/vendor/cua-motion/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('UPSTREAM.json', base), 'utf8'));
  for (const [path, hash] of Object.entries(manifest.sha256)) {
    if (path === 'render.js') continue; // Documented transparent-layer integration patch.
    assert.equal(createHash('sha256').update(readFileSync(new URL(path, base))).digest('hex'), hash, path);
  }
});

test('upstream comet motion lands on the recorded target at the recorded time and survives seeking', () => {
  const from = { x: 0.15, y: 0.2 }, to = { x: 0.8, y: 0.7 };
  for (const duration of [350, 35, 1]) {
    const model = cuaCursorPlan(from, to, 1000, 700, duration);
    const start = sampleCuaCursor(model.plan.points, 0), end = sampleCuaCursor(model.plan.points, duration);
    assert.equal(start.x, 150); assert.equal(start.y, 140);
    assert.ok(Math.abs(end.x - 800) < 1e-6); assert.ok(Math.abs(end.y - 490) < 1e-6);
    assert.ok(Math.abs(model.plan.events.find((e: any) => e.type === 'click').t - duration) < 1e-6);
    assert.deepEqual(cuaCursorPlan(from, to, 1000, 700, duration), model);
    assert.equal(model.plan.id, 'dc-comet-swoop');
  }
});

test('upstream Canvas renderer draws its own Cua artwork and tail without a demo background', () => {
  const previous = (globalThis as any).Path2D;
  (globalThis as any).Path2D = class { constructor(public path: string) {} };
  try {
    const model = cuaCursorPlan({ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }, 1000, 700, 350);
    const calls: Array<{ name: string; args: any[] }> = [];
    const context = new Proxy({}, { get: (_, name: string) => (...args: any[]) => {
      calls.push({ name, args });
      if (name === 'createRadialGradient') return { addColorStop() {} };
    }, set: () => true });
    renderFrame(context, 1000, 700, { ...model, candidate: cuaComet, t: 130, showPath: false, cursorOnly: true });
    assert.ok(calls.some(c => c.name === 'fill' && c.args[0]?.path?.startsWith('M55 30 C48 28')), 'actual cua.default artwork');
    assert.ok(calls.filter(c => c.name === 'lineTo').length > 5, 'upstream tapered comet tail');
    assert.ok(!calls.some(c => c.name === 'fillRect'), 'recording remains visible');
  } finally { (globalThis as any).Path2D = previous; }
});

test('only our action label remains outside the library canvas', () => {
  const html = renderToStaticMarkup(<CuaReplayCursor from={{ x: 0.1, y: 0.1 }} to={{ x: 0.8, y: 0.8 }} width={1000} height={700} durationMs={350} elapsedMs={350} label="Open results" reducedMotion={false} />);
  assert.match(html, /<canvas.*data-cursor-style="cua-dc-comet-swoop"/);
  assert.match(html, /data-review-cursor-label.*Open results/);
  assert.doesNotMatch(html, /<svg|<path|data-review-comet-trail/);
});

test('cursor stays 22 CSS pixels tall across Retina density and replay sizes, with its label anchored', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const saved = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement,
    Path2D: (globalThis as any).Path2D, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Path2D: class { constructor(public path: string) {} }, IS_REACT_ACT_ENVIRONMENT: true });
  let scale = 1; const stack: number[] = [], drawnScales: number[] = [];
  const context = new Proxy({}, { get: (_, name: string) => (...args: any[]) => {
    if (name === 'setTransform') scale = args[0];
    if (name === 'save') stack.push(scale);
    if (name === 'restore') scale = stack.pop()!;
    if (name === 'scale') scale *= args[0];
    if (name === 'fill' && args[0]?.path) drawnScales.push(scale);
    if (name === 'createRadialGradient') return { addColorStop() {} };
  }, set: () => true });
  dom.window.HTMLCanvasElement.prototype.getContext = (() => context) as any;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root')!);
  try {
    for (const pixelRatio of [1, 2]) for (const width of [500, 1000]) {
      Object.defineProperty(dom.window, 'devicePixelRatio', { configurable: true, value: pixelRatio });
      drawnScales.length = 0;
      await React.act(async () => root.render(<CuaReplayCursor from={{ x: 0.1, y: 0.1 }} to={{ x: 0.4, y: 0.5 }}
        width={width} height={700} durationMs={350} elapsedMs={1500} label="thinking" reducedMotion={false} />));
      // Upstream artwork is ~76 art units tall at a nominal 0.5 stage scale.
      assert.ok(Math.abs(drawnScales.at(-1)! * 76 / pixelRatio - 22) < 0.01);
      const label = document.querySelector('[data-review-cursor-label]') as HTMLElement;
      assert.ok(Math.abs(parseFloat(label.style.left) - (width * 0.4 + 14)) < 0.01);
      assert.ok(Math.abs(parseFloat(label.style.top) - 372) < 0.01);
    }
  } finally {
    await React.act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, saved);
  }
});

test('latency tags appear only at the shared slow-first-output threshold', () => {
  for (const ttftMs of [null, 0, 3300, SLOW_TTFT_MS - 1]) {
    assert.equal(renderToStaticMarkup(<ModelLatency waitMs={7700} ttftMs={ttftMs} />), '');
  }
  assert.equal(renderToStaticMarkup(<ModelLatency waitMs={30000} ttftMs={3300} />), '', 'total generation time is not first-output latency');
  const html = renderToStaticMarkup(<ModelLatency waitMs={14000} ttftMs={SLOW_TTFT_MS} />);
  assert.match(html, /Waited 10.0s for model output/);
  assert.match(html, /#fef3c7/);
});
