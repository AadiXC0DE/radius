import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readBrowserShellSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function cssRule(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return source.match(new RegExp(`(?:^|\\n)${escapedSelector}\\s*\\{[^}]*\\}`, 's'))?.[0] ?? ''
}

test('project group header keeps folder controls aligned independently of label width', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const headerRule = cssRule(stylesSource, '.tabs-sidebar__group-header')
  const projectNameRule = cssRule(
    stylesSource,
    ".tabs-sidebar__group-header[data-project-group='true'] .tabs-sidebar__group-name",
  )
  const controlsRule = cssRule(
    stylesSource,
    '.tabs-sidebar__group-toggle,\n.tabs-sidebar__group-disclosure,\n.tabs-sidebar__group-menu',
  )

  assert.match(headerRule, /width:\s*100%;/)
  assert.match(headerRule, /min-width:\s*0;/)
  assert.match(projectNameRule, /flex:\s*1\s+1\s+0;/)
  assert.doesNotMatch(projectNameRule, /flex:\s*0\s+1\s+auto;/)
  assert.match(controlsRule, /flex:\s*0\s+0\s+auto;/)
})
