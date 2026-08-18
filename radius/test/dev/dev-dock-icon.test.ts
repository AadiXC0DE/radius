import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildDockIconFrameOffsets,
  buildDevelopmentDockIconSvg,
  formatBranchLabel,
} from '../../src/main/lib/dev-dock-icon.ts'

const templateSvg = '<svg width="512" height="512">{{BRANCH_NAME_MARKUP}}</svg>'

test('dev dock icon svg replaces the exported placeholder with branch text', () => {
  const svg = buildDevelopmentDockIconSvg(templateSvg, 'browser_ide_base')

  assert.doesNotMatch(svg, /BRANCH_NAME_MARKUP/)
  assert.match(svg, /clip-path="url\(#radius-dev-branch-clip\)"/)
  assert.match(svg, /font-family="system-ui"/)
  assert.match(svg, /font-weight="700"/)
  assert.doesNotMatch(svg, /font-style=/)
  assert.doesNotMatch(svg, /letter-spacing=/)
  assert.match(svg, />browser_ide_base<\/text>/)
})

test('dev dock icon branch labels are escaped for svg text', () => {
  const svg = buildDevelopmentDockIconSvg(templateSvg, 'feature/<top>&dev')

  assert.match(svg, />feature\/&lt;top&gt;&amp;dev<\/text>/)
  assert.doesNotMatch(svg, />feature\/<top>&dev<\/text>/)
})

test('dev dock icon branch labels are not truncated or wrapped', () => {
  const longBranchName = 'feature/branch-name-that-is-too-long-for-the-dev-icon'

  assert.equal(formatBranchLabel(longBranchName), longBranchName)
  assert.match(buildDevelopmentDockIconSvg(templateSvg, longBranchName), /white-space: pre/)
})

test('dev dock icon svg animates the branch name on hover', () => {
  const svg = buildDevelopmentDockIconSvg(templateSvg, 'feature/branch-name-that-is-too-long-for-the-dev-icon')

  assert.match(svg, /svg:hover #radius-dev-branch-track/)
  assert.match(svg, /#radius-dev-branch-track \{\s*transform: translateX\(0\);/m)
  assert.match(svg, /animation: radius-dev-branch-marquee/)
  assert.match(svg, /linear infinite/)
  assert.match(svg, /0% \{ transform: translateX\(0\); \}/)
  assert.match(svg, /\d+% \{ transform: translateX\(-\d+px\); \}/)
  assert.match(svg, /\d+\.\d+% \{ transform: translateX\(\d+px\); \}/)
  assert.match(svg, /100% \{ transform: translateX\(0\); \}/)
})

test('dev dock icon static raster output does not include hover css', () => {
  const svg = buildDevelopmentDockIconSvg(templateSvg, 'feature/dev-icon', {
    includeHoverAnimation: false,
  })

  assert.doesNotMatch(svg, /transform="translate/)
  assert.doesNotMatch(svg, /svg:hover #radius-dev-branch-track/)
})

test('dev dock icon focus frames bake the ticker offset without hover css', () => {
  const svg = buildDevelopmentDockIconSvg(templateSvg, 'feature/dev-icon', {
    frameOffsetX: -42,
    includeHoverAnimation: false,
  })

  assert.match(svg, /transform="translate\(-42 0\)"/)
  assert.doesNotMatch(svg, /svg:hover #radius-dev-branch-track/)
})

test('dev dock icon first focus frame matches the static icon', () => {
  const staticSvg = buildDevelopmentDockIconSvg(templateSvg, 'feature/dev-icon', {
    includeHoverAnimation: false,
  })
  const firstFrameSvg = buildDevelopmentDockIconSvg(templateSvg, 'feature/dev-icon', {
    frameOffsetX: buildDockIconFrameOffsets(320)[0],
    includeHoverAnimation: false,
  })

  assert.equal(firstFrameSvg, staticSvg)
})

test('dev dock icon focus frame offsets start static, exit left, then re-enter from right', () => {
  const offsets = buildDockIconFrameOffsets(320)

  assert.equal(offsets[0], 0)
  assert.equal(offsets.at(-1), 0)
  assert.ok(Math.min(...offsets) < 0)
  assert.ok(Math.max(...offsets) > 0)
  assert.ok(offsets.length >= 96)

  const minIndex = offsets.indexOf(Math.min(...offsets))
  const maxIndex = offsets.indexOf(Math.max(...offsets))
  assert.ok(minIndex > 0)
  assert.ok(maxIndex > minIndex)
})

test('dev dock icon branch labels normalize refs heads prefixes', () => {
  assert.equal(
    formatBranchLabel('refs/heads/feature/dev-icon'),
    'feature/dev-icon',
  )
})
