import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readMainOmnibarOverlaySource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/main/features/navigation/omnibar-overlay.ts'),
    'utf8',
  )
}

test('native omnibar overlay width is capped by the window, not a fixed 1200px max', () => {
  const source = readMainOmnibarOverlaySource()

  assert.match(source, /function sanitizeRequest\(\s*request: OmnibarOverlayShowRequest,\s*maxAnchorWidth = 4096,/)
  assert.match(source, /const maxWidth = Number\.isFinite\(maxAnchorWidth\)/)
  assert.match(source, /Math\.min\(maxWidth, Math\.round\(anchor\.width\)\)/)
  assert.match(source, /sanitizeRequest\(rawRequest, sourceWindow\.getContentBounds\(\)\.width\)/)
  assert.match(source, /selectInitialText: request\?\.selectInitialText === false \? false : true/)
  assert.match(source, /initialSelectionStart:/)
  assert.doesNotMatch(source, /Math\.min\(1200, Math\.round\(anchor\.width\)\)/)
})
