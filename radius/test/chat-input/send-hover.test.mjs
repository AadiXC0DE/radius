import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../../../packages/chat-ui/src/styles/composer.css', import.meta.url), 'utf8')
const rule = selector => {
  const start = css.indexOf(`${selector} {`)
  assert.notEqual(start, -1, `Missing rule: ${selector}`)
  return css.slice(start + selector.length + 2, css.indexOf('}', start))
}

test('send hover uses a subtle theme-relative fill, not whole-button opacity', () => {
  assert.match(rule('.chat-input-card'), /--chat-input-send-hover-bg:\s*color-mix\(in srgb, var\(--theme-fg-primary, #191919\) 94%, var\(--chat-input-bg\)\)/)
  const hover = rule('.chat-input-card .chat-input-send:hover:not(:disabled)')
  assert.match(hover, /background:\s*var\(--chat-input-send-hover-bg\)/)
  assert.doesNotMatch(hover, /opacity:|color:/)
})

test('disabled send keeps its existing fill and opacity without hover feedback', () => {
  const disabled = rule('.chat-input-card .chat-input-send:disabled')
  assert.match(disabled, /opacity:\s*0\.45/)
  assert.doesNotMatch(disabled, /background:|color:/)
})

test('send feedback uses shared interaction timing and respects reduced motion', () => {
  assert.match(rule('.chat-input-card .chat-input-send'), /transition:\s*background-color var\(--interaction-duration, 80ms\)/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*[^{}]*\.chat-input-card \.chat-input-send\s*\{\s*transition: none;/)
})
