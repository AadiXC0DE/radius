import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'

const repositoryRoot = resolve(import.meta.dirname, '../../..')
const makefile = await readFile(resolve(repositoryRoot, 'Makefile'), 'utf8')

function recipeFor(target: string): string {
  const match = makefile.match(new RegExp(`^${target}:.*\\n((?:\\t.*\\n)+)`, 'm'))
  assert.ok(match, `expected ${target} recipe in the root Makefile`)
  return match[1]
}

test('make dev skips startup NUX and account auth by default while allowing explicit overrides', () => {
  const devRecipe = recipeFor('dev')

  assert.match(
    devRecipe,
    /BROWSER_SHELL_SKIP_STARTUP_NUX="\$\$\{BROWSER_SHELL_SKIP_STARTUP_NUX:-1\}"/,
  )
  assert.match(
    devRecipe,
    /RADIUS_AUTH_BYPASS="\$\$\{RADIUS_AUTH_BYPASS:-1\}"/,
  )
  assert.match(devRecipe, /\$\(MAKE\) dev-radius/)
})

test('make dev-nux bypasses the defaulted dev wrapper', () => {
  const nuxRecipe = recipeFor('dev-nux')

  assert.match(nuxRecipe, /\$\(MAKE\) \$\(NUX_DEV_TARGET\)/)
  assert.doesNotMatch(nuxRecipe, /\$\(MAKE\) dev(?:\s|$)/)
})
