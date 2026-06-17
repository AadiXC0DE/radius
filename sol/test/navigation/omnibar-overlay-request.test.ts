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

function readContractsSource(): string {
  return readFileSync(
    resolve(repoRoot, 'src/shared/omnibar-overlay/contracts.ts'),
    'utf8',
  )
}

test('native omnibar overlay width is capped by the window, not a fixed 1200px max', () => {
  const source = readMainOmnibarOverlaySource()

  assert.match(source, /function sanitizeRequest\(\s*request: OmnibarOverlayShowRequest,\s*maxAnchorWidth = 4096,/)
  assert.match(source, /const maxWidth = Number\.isFinite\(maxAnchorWidth\)/)
  assert.match(source, /Math\.min\(maxWidth, Math\.round\(anchor\.width\)\)/)
  assert.match(source, /sanitizeRequest\(\s*rawRequest,\s*sourceWindow\.getContentBounds\(\)\.width,/)
  assert.match(source, /selectInitialText: request\?\.selectInitialText === false \? false : true/)
  assert.match(source, /initialSelectionStart:/)
  assert.doesNotMatch(source, /Math\.min\(1200, Math\.round\(anchor\.width\)\)/)
})

test('native omnibar overlay update payload carries selection and default metadata', () => {
  const source = readMainOmnibarOverlaySource()
  const contracts = readContractsSource()

  assert.match(contracts, /export interface OmnibarOverlaySelection/)
  assert.match(contracts, /state: 'normal' \| 'keyword' \| 'action'/)
  assert.match(contracts, /selection\?: OmnibarOverlaySelection \| null/)
  assert.match(contracts, /defaultIndex\?: number \| null/)
  assert.match(source, /function sanitizeSelection\(rawSelection: unknown\): OmnibarOverlaySelection \| null/)
  assert.match(source, /function sanitizeDefaultIndex\(rawDefaultIndex: unknown\): number \| null/)
  assert.match(source, /const selection = sanitizeSelection\(request\?\.selection\)/)
  assert.match(source, /const defaultIndex = sanitizeDefaultIndex\(request\?\.defaultIndex\)/)
  assert.match(source, /selection,\s*defaultIndex,/)
})
