import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const radiusRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(path: string): string {
  return readFileSync(resolve(radiusRoot, path), 'utf8')
}

function sliceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  const endIndex = source.indexOf(end, startIndex + start.length)
  assert.notEqual(startIndex, -1, `Missing start marker: ${start}`)
  assert.notEqual(endIndex, -1, `Missing end marker: ${end}`)
  return source.slice(startIndex, endIndex)
}

test('sidebar whitespace context menu receives recently-closed state through TabsBarContext', () => {
  const sidebarSource = readRadiusSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )
  const tabsContextSource = readRadiusSource(
    'src/renderer/features/tabs/context/tabs-context.tsx',
  )

  const contextMenuHandler = sliceBetween(
    sidebarSource,
    'const handleSidebarContextMenu = useCallback',
    'const pinnedGroupsSectionStyle',
  )
  assert.match(contextMenuHandler, /event\.preventDefault\(\)/)
  assert.match(contextMenuHandler, /context: 'sidebar-background'/)
  assert.match(
    contextMenuHandler,
    /canReopenClosedEntry: await hasRecentlyClosedEntry\(\)/,
  )
  assert.match(sidebarSource, /onContextMenu=\{handleSidebarContextMenu\}/)

  const tabsBarContextProps = sliceBetween(
    tabsContextSource,
    'type TabsBarContextProps = Pick<',
    'const TabsBarContext = createContext',
  )
  assert.match(tabsBarContextProps, /\| 'hasRecentlyClosedEntry'/)

  const tabsBarActionRef = sliceBetween(
    tabsContextSource,
    'tabsBarActionRef.current = {',
    'const tabsBarActions = useMemo',
  )
  assert.match(
    tabsBarActionRef,
    /hasRecentlyClosedEntry: runtime\.hasRecentlyClosedEntry/,
  )

  const stableTabsBarActions = sliceBetween(
    tabsContextSource,
    'const tabsBarActions = useMemo',
    '// The workspace model publishes one coherent generation.',
  )
  assert.match(
    stableTabsBarActions,
    /hasRecentlyClosedEntry: \(\.\.\.args\) => currentActions\(\)\.hasRecentlyClosedEntry\(\.\.\.args\)/,
  )
})

test('enter focus mode only collapses the sidebar and exposes no edge-hover trigger', () => {
  const appSource = readRadiusSource('src/renderer/app/App.tsx')
  const appShell = sliceBetween(
    appSource,
    'function AppShell()',
    'function AppShortcuts',
  )

  assert.match(
    appShell,
    /const handleEnterFocusMode = useCallback\(\(\) => \{\s+beginSidebarToggleMeasurement\('button'\)\s+setSidebarCollapsed\(true\)/,
  )
  assert.match(appShell, /onEnterFocusMode=\{handleEnterFocusMode\}/)
  assert.doesNotMatch(appSource, /sidebar-overlay-hot-zone/)
})

test('Radius builds gate the sidebar context action with the renderer TypeScript project', () => {
  const packageJson = JSON.parse(readRadiusSource('package.json')) as {
    scripts?: Record<string, string>
  }
  const typecheckSource = readRadiusSource('scripts/typecheck-tabs-context.mjs')

  assert.match(packageJson.scripts?.build ?? '', /^pnpm typecheck:tabs-context &&/)
  assert.equal(
    packageJson.scripts?.['typecheck:tabs-context'],
    'node scripts/typecheck-tabs-context.mjs',
  )
  assert.match(typecheckSource, /tsconfig\.web\.json/)
  assert.match(typecheckSource, /hasRecentlyClosedEntry/)
  assert.match(typecheckSource, /tabs-sidebar\.tsx/)
  assert.match(typecheckSource, /tabs-context\.tsx/)
})
