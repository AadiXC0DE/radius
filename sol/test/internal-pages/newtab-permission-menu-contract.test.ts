import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const menuAnchorPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/components/newtab-menu-anchor.tsx',
)
const newtabPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/NewTab.tsx',
)
const dismissHookPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/use-dismiss-newtab-menu.ts',
)
const cssPath = join(
  import.meta.dirname,
  '../../src/renderer/shared/styles/browser-shell.css',
)

function cssBlocks(source: string, selector: string): string[] {
  return Array.from(
    source.matchAll(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`, 'gs')),
    (match) => match[0],
  )
}

function assertAnyCssBlockMatches(source: string, selector: string, pattern: RegExp): void {
  const blocks = cssBlocks(source, selector)
  assert.ok(
    blocks.some((block) => pattern.test(block)),
    `${selector} should match ${pattern}`,
  )
}

test('newtab permission menu renders above the composer stacking context', async () => {
  const [menuAnchorSource, newtabSource, dismissHookSource, cssSource] = await Promise.all([
    readFile(menuAnchorPath, 'utf8'),
    readFile(newtabPath, 'utf8'),
    readFile(dismissHookPath, 'utf8'),
    readFile(cssPath, 'utf8'),
  ])

  assert.match(menuAnchorSource, /import \{ createPortal \} from 'react-dom'/)
  assert.match(menuAnchorSource, /createPortal\(/)
  assert.match(menuAnchorSource, /document\.body/)
  assert.doesNotMatch(newtabSource, /data-newtab-active-menu|data-newtab-obscured-by-menu/)
  assert.match(dismissHookSource, /target\.closest\('\.newtab-dropdown-menu'\)/)
  assertAnyCssBlockMatches(cssSource, '.newtab-dropdown-menu', /z-index:\s*1000;/)
  assertAnyCssBlockMatches(cssSource, '.newtab-dropdown-menu', /background-color:\s*var\(--newtab-dropdown-bg,\s*#ffffff\);/)
  assert.doesNotMatch(
    cssSource,
    /data-newtab-active-menu='permissions'|data-newtab-obscured-by-menu/,
  )
})
