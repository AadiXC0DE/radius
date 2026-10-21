import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const styles = readFileSync(new URL('../../src/renderer/internal-pages/project-settings/styles.css', import.meta.url), 'utf8')
const sharedStyles = readFileSync(new URL('../../src/renderer/shared/styles/browser-shell.css', import.meta.url), 'utf8')

test('project settings primary buttons visibly change fill and border on hover without dimming their labels', () => {
  const hover = styles.match(/\.project-settings__button--primary:hover:not\(:disabled\)\s*\{([^}]+)\}/)?.[1]
  assert.ok(hover)
  assert.match(hover, /background: var\(--settings-primary-hover\)/)
  assert.match(hover, /border-color: var\(--settings-primary-hover\)/)
  assert.doesNotMatch(hover, /filter:|opacity:|color: var\(--settings-primary-text\)/)
  assert.match(styles, /--settings-primary-hover: color-mix\(in srgb, var\(--settings-primary\) 88%, var\(--settings-primary-text\)\)/)
})

test('primary-button hover reuses the shared 80 ms duration and respects Reduced Motion', () => {
  const primary = styles.match(/\.project-settings__button--primary\s*\{([^}]+)\}/)?.[1]
  assert.ok(primary)
  assert.match(primary, /transition: background-color var\(--sidebar-interaction-duration\) ease,\s*border-color var\(--sidebar-interaction-duration\) ease/)
  assert.match(sharedStyles, /--interaction-duration: 80ms;/)
  assert.match(sharedStyles, /--sidebar-interaction-duration: var\(--interaction-duration\);/)
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.project-settings__button--primary\s*\{\s*transition: none;/)
})
