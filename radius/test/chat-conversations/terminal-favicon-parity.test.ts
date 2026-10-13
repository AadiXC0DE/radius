import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import {
  getTerminalPageFaviconDataUri,
} from '../../src/renderer/features/tabs/lib/chat-page-favicon.ts'

const nativeRoot = new URL('../../native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/', import.meta.url)
const glyph = readFileSync(new URL('RadiusNativeOmniboxTerminalGlyph.swift', nativeRoot), 'utf8')
const editor = readFileSync(new URL('RadiusNativeOmniboxEditor.swift', nativeRoot), 'utf8')

// Compare the independently encoded SVG and native paths in one coordinate
// space so changing the menu glyph cannot silently leave tab artwork behind.
function nativeNumber(expression: string): number {
  const parts = expression.trim().split('/').map(Number)
  assert.ok(parts.length <= 2 && parts.every(Number.isFinite))
  return parts.length === 2 ? parts[0] / parts[1] : parts[0]
}

test('terminal favicons have the Command-T glyph geometry in both themes', () => {
  assert.match(editor, /case \.terminal:\s*iconView.image = RadiusNativeOmniboxTerminalGlyph.image/)
  const size = glyph.match(/CGSize\(width: ([\d.]+), height: ([\d.]+)\)/)!
  const rect = glyph.match(/CGRect\(x: ([^,]+), y: ([^,]+), width: ([^,]+), height: ([^)]+)\)/)!
  const corners = glyph.match(/cornerWidth: ([^,]+), cornerHeight: ([^,]+),/)!
  const stroke = glyph.match(/strokeWidth: CGFloat = ([^\n]+)/)!
  const points = [...glyph.matchAll(/CGPoint\(x: ([^,]+), y: ([^)]+)\)/g)]
    .flatMap(point => [nativeNumber(point[1]), nativeNumber(point[2])])
  assert.equal(points.length, 10)
  assert.match(glyph, /setLineCap\(\.round\)/)
  assert.match(glyph, /setLineJoin\(\.round\)/)
  assert.match(glyph, /flipped: true/)

  for (const theme of ['light', 'dark'] as const) {
    const uri = getTerminalPageFaviconDataUri(theme)
    const dom = new JSDOM(decodeURIComponent(uri.split(',')[1]), { contentType: 'image/svg+xml' })
    try {
      const svg = dom.window.document.documentElement
      const scale = 60 / Number(size[1])
      assert.equal(Number(size[1]), Number(size[2]))
      assert.equal(svg.getAttribute('viewBox'), '0 0 60 60')
      assert.equal(Number(svg.getAttribute('stroke-width')), nativeNumber(stroke[1]) * scale)
      assert.equal(svg.getAttribute('stroke-linecap'), 'round')
      assert.equal(svg.getAttribute('stroke-linejoin'), 'round')
      assert.equal(svg.getAttribute('fill'), 'none')
      assert.equal(svg.getAttribute('color'), theme === 'dark' ? '#FFFFFF' : '#24292f')
      const outline = svg.querySelector('rect')!
      for (const [index, key] of ['x', 'y', 'width', 'height'].entries()) {
        assert.equal(Number(outline.getAttribute(key)), nativeNumber(rect[index + 1]) * scale)
      }
      assert.equal(Number(outline.getAttribute('rx')), nativeNumber(corners[1]) * scale)
      assert.equal(nativeNumber(corners[1]), nativeNumber(corners[2]))
      const expected = points.map(value => value * scale)
      const [x1, y1, x2, y2, x3, y3, x4, y4, x5, y5] = expected
      assert.equal(y4, y5)
      assert.equal(svg.querySelector('path')?.getAttribute('d'),
        `M${x1} ${y1} ${x2} ${y2} ${x3} ${y3}M${x4} ${y4}H${x5}`)
    } finally {
      dom.window.close()
    }
  }
})
