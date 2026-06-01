import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

for (const page of ['newtab', 'downloads', 'chat']) {
  test(`${page} internal page declares the logomark favicon asset`, () => {
    const pageRoot = resolve(repoRoot, 'src/renderer/internal-pages', page)
    const html = readFileSync(resolve(pageRoot, 'index.html'), 'utf8')

    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\.\/assets\/favicon\.svg" \/>/)
    assert.equal(existsSync(resolve(pageRoot, 'assets/favicon.svg')), true)
  })
}
