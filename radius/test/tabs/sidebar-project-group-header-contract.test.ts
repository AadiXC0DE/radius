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

test('sidebar projects header stays above project groups and opens picked projects', () => {
  const chromeSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar-chrome.tsx',
  )
  const sidebarSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const projectsHeaderRule = cssRule(stylesSource, '.tabs-sidebar__projects-header')
  const projectsHeaderAfterEmptyPinnedRule = cssRule(
    stylesSource,
    ".tabs-sidebar__pinned-section[data-empty='true'] + .tabs-sidebar__projects-header",
  )
  const projectsHeaderDividerRule = cssRule(stylesSource, '.tabs-sidebar__projects-header::after')
  const projectsSectionDividerRule = cssRule(stylesSource, '.tabs-sidebar__section-boundary::before')
  const emptyNormalTabsRule = cssRule(stylesSource, '.tabs-sidebar__list:empty')
  const normalTabsAfterProjectsRule = cssRule(
    stylesSource,
    ".tabs-sidebar__pinned-groups-section + .tabs-sidebar__section-boundary[data-boundary-id='pinned-tab-groups:normal-tabs'] + .tabs-sidebar__list",
  )
  const normalTabsAfterPinnedGroupsRule = cssRule(
    stylesSource,
    ".tabs-sidebar__pinned-groups-section + .tabs-sidebar__section-boundary[data-boundary-id='pinned-tab-groups:normal-tabs'][data-line-visible='true'] + .tabs-sidebar__list",
  )
  const projectsHeaderIndex = sidebarSource.indexOf('<TabsSidebarProjectsHeader')
  const projectsTitleIndex = chromeSource.indexOf(
    'className="tabs-sidebar__projects-title"',
  )
  const projectsChevronIndex = chromeSource.indexOf(
    'className="tabs-sidebar__projects-chevron"',
  )
  const scrollAreaIndex = sidebarSource.indexOf('className="tabs-sidebar__scroll-area"')
  const projectsSectionBoundaryIndex = sidebarSource.indexOf(
    '<TabsSidebarSectionBoundary',
    projectsHeaderIndex,
  )
  const normalTabsListIndex = sidebarSource.indexOf(
    'className="tabs-sidebar__list"',
    projectsSectionBoundaryIndex,
  )

  assert.match(chromeSource, /<span className="tabs-sidebar__projects-title">Projects<\/span>/)
  assert.doesNotMatch(chromeSource, /ListFilter|tabs-sidebar__projects-filter/)
  assert.match(chromeSource, /<FolderPlus/)
  assert.match(chromeSource, /<ChevronRight/)
  assert.match(chromeSource, /aria-expanded=\{!collapsed\}/)
  assert.ok(projectsTitleIndex >= 0)
  assert.ok(projectsChevronIndex > projectsTitleIndex)
  assert.ok(projectsHeaderIndex >= 0)
  assert.ok(projectsHeaderIndex < scrollAreaIndex)
  assert.ok(projectsSectionBoundaryIndex > scrollAreaIndex)
  assert.ok(projectsSectionBoundaryIndex < normalTabsListIndex)
  assert.match(sidebarSource, /pickAgentProjectDirectory\(\)/)
  assert.match(sidebarSource, /attachProjectToBrowserTabAndGroup\([\s\S]*workspaceKind: 'project'/)
  assert.match(projectsHeaderRule, /height:\s*30px;/)
  assert.match(projectsHeaderRule, /padding:\s*0\s+9px\s+0\s+14px;/)
  assert.match(projectsHeaderAfterEmptyPinnedRule, /margin-top:\s*4px;/)
  assert.match(
    stylesSource,
    /\.tabs-sidebar__projects-add\s*\{[^}]*width:\s*22px;[^}]*padding:\s*0\s+3px;/,
  )
  assert.equal(projectsHeaderDividerRule, '')
  assert.match(projectsSectionDividerRule, /height:\s*1px;/)
  assert.match(emptyNormalTabsRule, /padding-bottom:\s*0;/)
  assert.match(normalTabsAfterProjectsRule, /padding-top:\s*0;/)
  assert.match(normalTabsAfterPinnedGroupsRule, /padding-top:\s*8px;/)
})

test('adding a project restores reused groups to the Projects section', () => {
  const tabsContextSource = readBrowserShellSource(
    'src/renderer/features/tabs/context/tabs-context.tsx',
  )

  assert.match(
    tabsContextSource,
    /runtime\.addTabToGroup\([\s\S]*?\{ pinned: options\.pinned \},/,
  )
  assert.match(
    tabsContextSource,
    /createGroupWithTab\(tabId, \{[\s\S]*?pinned,[\s\S]*?projectId: project\.id/,
  )
})

test('Projects supersection keeps its project placeholder collapsible', () => {
  const sidebarSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const emptyRowRule = cssRule(stylesSource, '.tabs-sidebar__projects-empty-row')
  const emptyProjectsSectionRule = cssRule(
    stylesSource,
    ".tabs-sidebar__pinned-groups-section[data-empty='true']",
  )
  const projectsPinnedGroupsBoundaryRule = cssRule(
    stylesSource,
    '.tabs-sidebar__projects-pinned-groups-boundary',
  )
  const collapsedProjectsBoundaryRule = cssRule(
    stylesSource,
    ".tabs-sidebar__projects-pinned-groups-boundary[data-projects-collapsed='true']",
  )
  const collapsedProjectsBoundaryLineRule = cssRule(
    stylesSource,
    ".tabs-sidebar__projects-pinned-groups-boundary[data-projects-collapsed='true']::before",
  )

  assert.match(sidebarSource, /<span className="tabs-sidebar__projects-empty-title">Add a project<\/span>/)
  assert.match(sidebarSource, /<button\s+type="button"\s+className="tabs-sidebar__projects-empty-add"[\s\S]*?disabled=\{addingProject\}[\s\S]*?onClick=\{handleAddProject\}/)
  assert.match(sidebarSource, /<img className="tabs-sidebar__projects-empty-icon" src=\{projectFolderIconDataUri\(\)\}/)
  assert.match(sidebarSource, /PROJECTS_EMPTY_ROW_HEIGHT_PX = 88/)
  assert.match(sidebarSource, /PROJECTS_EMPTY_SECTION_BOTTOM_GUTTER_PX = 8/)
  assert.match(emptyRowRule, /height:\s*var\(--tabs-sidebar-projects-empty-height\);/)
  assert.match(emptyRowRule, /padding:\s*0;/)
  assert.doesNotMatch(emptyRowRule, /pointer-events:\s*none/)
  const button = cssRule(stylesSource, '.tabs-sidebar__projects-empty-add')
  assert.match(button, /gap:\s*8px;/)
  assert.match(button, /padding:\s*0\s+12px;/)
  assert.match(button, /font-size:\s*13px;/)
  assert.match(button, /line-height:\s*18px;/)
  assert.match(button, /var\(--sidebar-interaction-duration\)/)
  assert.match(emptyProjectsSectionRule, /padding-bottom:\s*8px;/)
  assert.match(projectsPinnedGroupsBoundaryRule, /height:\s*8px;/)
  assert.match(collapsedProjectsBoundaryRule, /height:\s*8px;/)
  assert.match(collapsedProjectsBoundaryLineRule, /top:\s*4px;/)
  assert.match(
    sidebarSource,
    /projectsSectionCollapsed = collapsedSectionIds\.has\('pinned-tab-groups'\)/,
  )
  assert.match(
    sidebarSource,
    /projectsSectionCollapsed \? null : projectsSectionEmpty/,
  )
})

test('ordinary pinned tab groups render below and outside the Projects section', () => {
  const sidebarSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )
  const projectRowsIndex = sidebarSource.indexOf(
    'renderRows={renderedProjectPinnedGroupRows}',
  )
  const projectsBoundaryIndex = sidebarSource.indexOf(
    'className="tabs-sidebar__projects-pinned-groups-boundary"',
  )
  const ordinaryRowsIndex = sidebarSource.indexOf(
    'renderRows={renderedOrdinaryPinnedGroupRows}',
  )
  const tabsHeaderIndex = sidebarSource.indexOf('<TabsSidebarTabsHeader')

  assert.match(
    sidebarSource,
    /projectPinnedTabGroups = useMemo\([\s\S]*?filter\(\(group\) => isProjectFolderTabGroup\(group\)\)/,
  )
  assert.match(
    sidebarSource,
    /ordinaryPinnedTabGroups = useMemo\([\s\S]*?filter\(\(group\) => !isProjectFolderTabGroup\(group\)\)/,
  )
  assert.match(
    sidebarSource,
    /pinnedTabGroupsForLayout = projectsSectionCollapsed\s*\? ordinaryPinnedTabGroups\s*:\s*visualPinnedTabGroups/,
  )
  assert.match(sidebarSource, /pinnedGroupCollapsed:\s*false/)
  assert.ok(projectRowsIndex >= 0)
  assert.ok(projectsBoundaryIndex > projectRowsIndex)
  assert.ok(tabsHeaderIndex > projectsBoundaryIndex)
  assert.ok(ordinaryRowsIndex > tabsHeaderIndex)
  assert.match(
    sidebarSource,
    /lineVisible=\{renderedOrdinaryPinnedGroupRows\.length > 0\}/,
  )
})

test('Tabs supersection header clears only regular tabs', () => {
  const chromeSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar-chrome.tsx',
  )
  const sidebarSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const tabsHeaderRule = cssRule(stylesSource, '.tabs-sidebar__tabs-header')
  const tabsClearRule = cssRule(stylesSource, '.tabs-sidebar__tabs-clear')
  const hiddenPinnedGroupsDividerRule = cssRule(
    stylesSource,
    ".tabs-sidebar__section-boundary[data-boundary-id='pinned-tab-groups:normal-tabs'][data-line-visible='false']::before",
  )
  const projectsBoundaryIndex = sidebarSource.indexOf(
    'className="tabs-sidebar__projects-pinned-groups-boundary"',
  )
  const tabsHeaderIndex = sidebarSource.indexOf('<TabsSidebarTabsHeader')
  const ordinaryPinnedRowsIndex = sidebarSource.indexOf(
    'renderRows={renderedOrdinaryPinnedGroupRows}',
  )
  const pinnedBoundaryIndex = sidebarSource.indexOf('<TabsSidebarSectionBoundary')
  const normalTabsListIndex = sidebarSource.indexOf(
    'className="tabs-sidebar__list"',
    tabsHeaderIndex,
  )

  assert.match(chromeSource, /className="tabs-sidebar__tabs-header-title">Tabs<\/span>/)
  assert.match(chromeSource, /<ArrowDown/)
  assert.match(chromeSource, /<span>Clear<\/span>/)
  assert.doesNotMatch(chromeSource, /Tidy/)
  assert.match(tabsHeaderRule, /height:\s*30px;/)
  assert.match(tabsHeaderRule, /padding:\s*0\s+11px\s+0\s+14px;/)
  assert.match(tabsClearRule, /padding:\s*0\s+6px\s+0\s+3px;/)
  assert.match(hiddenPinnedGroupsDividerRule, /opacity:\s*0;/)
  assert.ok(projectsBoundaryIndex >= 0)
  assert.ok(tabsHeaderIndex > projectsBoundaryIndex)
  assert.ok(ordinaryPinnedRowsIndex > tabsHeaderIndex)
  assert.ok(pinnedBoundaryIndex > ordinaryPinnedRowsIndex)
  assert.ok(normalTabsListIndex > pinnedBoundaryIndex)
  assert.match(sidebarSource, /if \(tab\.pinned\) excludedTabIds\.add\(tab\.tabId\)/)
  assert.match(sidebarSource, /if \(!group\.pinned\) continue/)
  assert.match(sidebarSource, /const closed = await removeTab\(tabId\)/)
  assert.match(sidebarSource, /if \(!closed\) break/)
})
