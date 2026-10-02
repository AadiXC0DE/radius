import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { CanvasRenderer, type IRenderable } from '../../../packages/ghostty-terminal/vendor/ghostty-web/lib/renderer.ts'
import { CellFlags, type GhosttyCell } from '../../../packages/ghostty-terminal/vendor/ghostty-web/lib/types.ts'

test('blank cells skip glyph drawing but retain backgrounds, decorations, selection and graphemes', () => {
  const dom = new JSDOM('<canvas></canvas>')
  const saved = ['window', 'document'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document })
  const ink: string[] = [], fills: unknown[] = []
  let strokes = 0
  const ctx = new Proxy({ fillStyle: '',
    measureText: () => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }),
    fillText: (value: string) => ink.push(value),
    fillRect(...args: number[]) { fills.push({ color: this.fillStyle, args }) },
    stroke: () => { strokes++ },
  }, { get: (target, name) => Reflect.get(target, name) ?? (() => {}) })
  const canvas = dom.window.document.querySelector('canvas')!
  dom.window.HTMLCanvasElement.prototype.getContext = (() => ctx) as typeof canvas.getContext
  const blank: GhosttyCell = { codepoint: 0, width: 1, fg_r: 1, fg_g: 2, fg_b: 3,
    bg_r: 12, bg_g: 34, bg_b: 56, flags: 0, hyperlink_id: 0, grapheme_len: 0 }
  let line = Array.from({ length: 120 }, () => ({ ...blank }))
  const buffer: IRenderable = { getLine: () => line, getCursor: () => ({ x: 0, y: 0, visible: false }),
    getDimensions: () => ({ cols: 120, rows: 1 }), isRowDirty: () => true, clearDirty() {},
    getGraphemeString: () => ' \u0301' }
  const renderer = new CanvasRenderer(canvas, { cursorBlink: false })
  try {
    renderer.render(buffer, true)
    assert.equal(ink.length, 0, 'blank screen must not shape/draw a glyph for every cell')
    assert(fills.length >= 120, 'colored blank-cell backgrounds must still paint')
    line = [{ ...blank, flags: CellFlags.UNDERLINE }, { ...blank, codepoint: 32, flags: CellFlags.STRIKETHROUGH },
      { ...blank, codepoint: 32, grapheme_len: 1 }, { ...blank, codepoint: 65 }]
    renderer.render(buffer, true)
    assert.deepEqual(ink, [' ', ' ', ' \u0301', 'A'])
    assert.equal(strokes, 2)
    ink.length = 0
    line = [{ ...blank, hyperlink_id: 7 }]
    renderer.setHoveredHyperlinkId(7)
    renderer.render(buffer, true)
    assert.equal(strokes, 3, 'hovered links retain underlining even on spaces')
    // Selection backgrounds are independent of the text pass.
    renderer.setSelectionManager({ hasSelection: () => true,
      getSelectionCoords: () => ({ startRow: 0, endRow: 0, startCol: 0, endCol: 1 }),
      getDirtySelectionRows: () => new Set(), clearDirtySelectionRows() {},
    } as unknown as Parameters<CanvasRenderer['setSelectionManager']>[0])
    renderer.setHoveredHyperlinkId(0); line = [{ ...blank }]; ink.length = 0
    renderer.render(buffer, true)
    assert.equal(ink.length, 0)
    assert(fills.some(value => (value as {color: string}).color === '#d4d4d4'))
  } finally {
    renderer.dispose(); dom.window.close()
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})

for (const useFontBounds of [true, false]) test(`bar cursor follows the text baseline using ${useFontBounds ? 'font' : 'glyph fallback'} metrics`, () => {
  const dom = new JSDOM('<canvas></canvas>')
  const saved = ['window', 'document'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document })
  const rectangles: Array<{ color: string; x: number; y: number; width: number; height: number }> = []
  dom.window.HTMLCanvasElement.prototype.getContext = (() => {
    const context = {
      font: '12px monospace', fillStyle: '',
      measureText(text: string) {
        const size = Number.parseFloat(this.font)
        return {
          width: size * .6 * text.length,
          actualBoundingBoxAscent: size * .75,
          actualBoundingBoxDescent: text.includes('g') ? size * .25 : 0,
          ...(useFontBounds ? { fontBoundingBoxAscent: size * 11 / 12, fontBoundingBoxDescent: size * .25 } : {}),
        }
      },
      fillRect(x: number, y: number, width: number, height: number) { rectangles.push({ color: this.fillStyle, x, y, width, height }) },
    }
    return new Proxy(context, { get: (target, name) => Reflect.get(target, name) ?? (() => {}) })
  }) as typeof dom.window.HTMLCanvasElement.prototype.getContext
  const buffer: IRenderable = {
    getLine: () => null, getCursor: () => ({ x: 37, y: 1, visible: true }),
    getDimensions: () => ({ cols: 60, rows: 3 }), isRowDirty: () => false, clearDirty() {},
  }
  try {
    for (const scale of [1, 1.25, 1.5, 2, 3]) for (const fontSize of [9, 12, 13, 20, 28]) {
      Object.defineProperty(dom.window, 'devicePixelRatio', { configurable: true, value: scale })
      const canvas = dom.window.document.querySelector('canvas')!
      const renderer = new CanvasRenderer(canvas, { fontSize, cursorStyle: 'bar', cursorBlink: false, theme: { cursor: '#123abc' } })
      try {
        rectangles.length = 0
        renderer.render(buffer, true)
        const caret = rectangles.find(rect => rect.color === '#123abc')!
        const metrics = renderer.getMetrics()
        const ascent = useFontBounds ? fontSize * 11 / 12 : fontSize * .75
        assert.equal(metrics.width, Math.ceil(fontSize * .6), 'font metrics must not change column widths')
        assert.equal(metrics.baseline, Math.ceil(ascent) + 1, 'position text using the actual font ascent')
        assert.equal(metrics.height, Math.ceil(ascent + fontSize * .25) + 2, 'include measured descenders, not an invented descent for M')
        assert.equal(caret.width * scale, Math.max(1, Math.round(scale)), `bar thickness at ${fontSize}px / ${scale}x`)
        for (const edge of [caret.x, caret.y, caret.x + caret.width, caret.y + caret.height]) {
          assert(Math.abs(edge * scale - Math.round(edge * scale)) < 1e-9, 'caret edges must land on physical pixels')
        }
        assert.equal(caret.y, Math.round(metrics.height * scale) / scale)
        assert.equal(Math.round((caret.y + caret.height) * scale), Math.round(2 * metrics.height * scale))
        assert.equal(caret.height, (Math.round(2 * metrics.height * scale) - Math.round(metrics.height * scale)) / scale)
        // Changing bar height must not alter the other cursor modes.
        rectangles.length = 0; renderer.setCursorStyle('block'); renderer.render(buffer, true)
        const block = rectangles.find(rect => rect.color === '#123abc')!
        assert.equal(block.width, metrics.width); assert.equal(block.height, metrics.height)
        rectangles.length = 0; renderer.setCursorStyle('underline'); renderer.render(buffer, true)
        const underline = rectangles.find(rect => rect.color === '#123abc')!
        assert.equal(underline.width, metrics.width)
        assert.equal(underline.height, Math.max(2, Math.floor(metrics.height * .15)))
      } finally { renderer.dispose() }
    }
  } finally {
    dom.window.close()
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name) }
  }
})
