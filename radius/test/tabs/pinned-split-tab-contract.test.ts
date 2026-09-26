import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('pinned split tiles use the split icon in sidebar and horizontal layouts', () => {
  const sidebar = readSource(
    'src/renderer/features/tabs/components/tabs-sidebar-pinned-section.tsx',
  )
  const horizontal = readSource('src/renderer/features/tabs/components/tabs-bar.tsx')

  assert.match(sidebar, /const isSplitGroup = entry\.kind === 'split'/)
  assert.match(sidebar, /data-icon="split"/)
  assert.match(sidebar, /isSplitGroup \? \(\s*<span[\s\S]*?<SplitTabIcon \/>/)

  assert.match(horizontal, /const isSplitGroup = entry\.kind === 'split'/)
  assert.match(horizontal, /data-icon=\{isSplitGroup \? 'split' : undefined\}/)
  assert.match(horizontal, /isSplitGroup \? \(\s*<SplitTabIcon \/>/)
})

test('pinned split tiles enter drag paths with every split leaf', () => {
  const sidebar = readSource(
    'src/renderer/features/tabs/components/tabs-sidebar-pinned-section.tsx',
  )
  const sidebarController = readSource(
    'src/renderer/features/tabs/hooks/use-sidebar-tab-drag-controller.ts',
  )
  const horizontal = readSource('src/renderer/features/tabs/components/tabs-bar.tsx')
  const runtime = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.doesNotMatch(sidebar, /if \(isSplitGroup\) return/)
  assert.match(sidebarController, /draggedTabIds: entry\.leaves\.map\(\(leaf\) => leaf\.tabId\)/)
  assert.doesNotMatch(horizontal, /if \(isSplitGroup\) return\s*dragSessionRef\.current =/)
  assert.match(horizontal, /draggedTabIds: entry\.leaves\.map\(\(leaf\) => leaf\.tabId\)/)
  assert.match(runtime, /type: 'setPinned',[\s\S]*?tabs: targetHandles/)
})
