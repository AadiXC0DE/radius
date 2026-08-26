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

function transitionDeclaration(rule: string): string {
  return rule.match(/transition:\s*([^;]+);/s)?.[1] ?? ''
}

test('activating a tab does not animate the selected surface from transparent', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const tabSurfaceSelectors = [
    '.tab',
    '.horizontal-pinned-tab',
    '.tabs-sidebar__tab',
    '.tabs-sidebar__pinned-tab',
  ]
  const activeSurfaceSelectors = [
    '.tab[data-active=\'true\']',
    '.horizontal-pinned-tab[data-active=\'true\']',
    '.tabs-sidebar__tab[data-active=\'true\']',
    '.tabs-sidebar__pinned-tab[data-active=\'true\']',
  ]

  for (const selector of activeSurfaceSelectors) {
    assert.doesNotMatch(
      transitionDeclaration(cssRule(stylesSource, selector)),
      /\b(?:background(?:-color)?|border-color|box-shadow|color)\b/,
      `${selector} should switch selected paint immediately`,
    )
  }

  for (const selector of tabSurfaceSelectors) {
    assert.doesNotMatch(
      transitionDeclaration(cssRule(stylesSource, selector)),
      /\b(?:background(?:-color)?|border-color|box-shadow|color)\b/,
      `${selector} should not animate the previously selected paint after activation`,
    )
  }

  assert.doesNotMatch(
    transitionDeclaration(cssRule(stylesSource, '.tabs-sidebar__group-background-span')),
    /\bopacity\b/,
    'project/group selection backgrounds should appear and disappear in the activation frame',
  )
  assert.match(
    cssRule(stylesSource, '.tabs-sidebar:not([data-tab-dragging=\'true\']) .tabs-sidebar__tab:not([data-active=\'true\']):active'),
    /background:\s*#ffffff;/,
    'pressed inactive sidetabs should use the same solid surface as active tabs when not dragging',
  )
  assert.match(
    cssRule(stylesSource, ':root.dark .tabs-sidebar:not([data-tab-dragging=\'true\']) .tabs-sidebar__tab:not([data-active=\'true\']):active'),
    /background:\s*var\(--window-c-tab-active-bg\);/,
    'pressed inactive sidetabs should use the dark active surface in dark mode when not dragging',
  )
  assert.equal(transitionDeclaration(cssRule(stylesSource, '.tab-active-bg')), 'none')
  assert.equal(transitionDeclaration(cssRule(stylesSource, ':root.dark .tab-active-bg')), '')
  assert.equal(transitionDeclaration(cssRule(stylesSource, ':root.dark .tab[data-active=\'true\']')), '')
  assert.doesNotMatch(
    transitionDeclaration(cssRule(stylesSource, ':root.dark .tab-flare svg')),
    /\bfill\b/,
  )
})

test('sidebar pointer activation is not replayed by the following click', () => {
  const actionsSource = readBrowserShellSource(
    'src/renderer/features/tabs/hooks/use-sidebar-row-actions.ts',
  )
  const sidebarSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )

  assert.match(actionsSource, /activeTabId:\s*number \| null/)
  assert.match(actionsSource, /const activeTabIdRef = useRef\(activeTabId\)/)
  assert.match(actionsSource, /if \(activeTabIdRef\.current === tabId\) return/)
  assert.match(sidebarSource, /useSidebarRowActions\(\{[\s\S]*?activeTabId,/)
  for (const path of [
    'src/renderer/features/tabs/components/tabs-sidebar-ungrouped-tab-row.tsx',
    'src/renderer/features/tabs/components/tabs-sidebar-group-tab-row.tsx',
    'src/renderer/features/tabs/components/tabs-sidebar-pinned-section.tsx',
  ]) {
    assert.match(
      readBrowserShellSource(path),
      /onClick=\{\(event\) => \{\s*if \(event\.currentTarget\.dataset\.active === 'true'\) return/,
      `${path} should not replay a pointer-down selection on click`,
    )
  }
})

test('sidebar selection and structure consume one coherent workspace generation directly', () => {
  const contextSource = readBrowserShellSource(
    'src/renderer/features/tabs/context/tabs-context.tsx',
  )
  const runtimeSource = readBrowserShellSource(
    'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const sidebarSource = readBrowserShellSource(
    'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  )
  assert.doesNotMatch(contextSource, /useCoalescedTabsBarState/)
  assert.doesNotMatch(contextSource, /TABS_BAR_CLOSE_QUIET_WINDOW_MS/)
  assert.match(contextSource, /const tabsBarContextValue = useMemo<TabsBarContextProps>\(\(\) => \(\{[\s\S]*\.\.\.tabsBarState/)
  assert.match(runtimeSource, /const renderedActiveTabId = workspaceSnapshot\.activeTabId/)
  assert.match(runtimeSource, /const renderedTabGroups = workspaceSnapshot\.groups/)
  assert.match(runtimeSource, /const renderedTabGroupSections = workspaceSnapshot\.sections/)
  assert.doesNotMatch(runtimeSource, /hasPublishedWorkspaceSnapshot/)
  assert.match(sidebarSource, /const sidebarTabGroups = tabGroupSections/)
  assert.doesNotMatch(sidebarSource, /function orderPinnedGroupsBySidebarSection/)
})

test('pinned tab hover surfaces are suppressed while dragging a tab', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(
    stylesSource,
    /\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\)\s+\.tabs-sidebar__pinned-tab:not\(\[data-active='true'\]\):hover,\s*\n\.tabs-sidebar__pinned-tab:not\(\[data-active='true'\]\)\[data-hovered='true'\]/,
    'sidebar pinned tab hover should be gated by the sidebar drag state',
  )
  assert.match(
    stylesSource,
    /:root\.dark\s+\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\)\s+\.tabs-sidebar__pinned-tab:not\(\[data-active='true'\]\):hover,\s*\n:root\.dark\s+\.tabs-sidebar__pinned-tab:not\(\[data-active='true'\]\)\[data-hovered='true'\]/,
    'dark sidebar pinned tab hover should be gated by the sidebar drag state',
  )
  assert.match(
    stylesSource,
    /\.profile-switcher-pill:not\(\[data-tab-dragging='true'\]\)\s+\.horizontal-pinned-tab:not\(\[data-active='true'\]\):hover,\s*\n\.horizontal-pinned-tab:not\(\[data-active='true'\]\)\[data-hovered='true'\]/,
    'horizontal pinned tab hover should be gated by the horizontal drag state',
  )
  assert.match(
    stylesSource,
    /:root\.dark\s+\.profile-switcher-pill:not\(\[data-tab-dragging='true'\]\)\s+\.horizontal-pinned-tab:not\(\[data-active='true'\]\):hover,\s*\n:root\.dark\s+\.horizontal-pinned-tab:not\(\[data-active='true'\]\)\[data-hovered='true'\]/,
    'dark horizontal pinned tab hover should be gated by the horizontal drag state',
  )
})

test('horizontal tab group outer radius is owned by the stable surface', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const groupRunRule = cssRule(stylesSource, '.tab-group-run')
  const groupSurfaceRule = cssRule(stylesSource, '.tab-group-run__surface')
  const groupLabelRule = cssRule(stylesSource, '.tab-group-run__label')
  const groupCloseRule = cssRule(stylesSource, '.tab-group-run__close')
  const collapsedLabelRule = cssRule(
    stylesSource,
    '.tab-group-run[data-collapsed=\'true\'] .tab-group-run__label',
  )
  const collapsedActiveLabelRule = cssRule(
    stylesSource,
    '.tab-group-run[data-collapsed=\'true\'][data-collapsed-active-visible=\'true\'] .tab-group-run__label',
  )

  assert.match(
    groupRunRule,
    /--tabs-horizontal-group-radius:\s*10px;/,
    'horizontal group radius should be a single token',
  )
  assert.match(
    groupSurfaceRule,
    /border-radius:\s*var\(--tabs-horizontal-group-radius\);/,
    'the stable surface should own the visible horizontal group rounding',
  )
  assert.match(
    groupLabelRule,
    /border-radius:\s*0;/,
    'the label should not swap outer corner radii while collapsing',
  )
  assert.match(
    groupCloseRule,
    /border-radius:\s*0;/,
    'the close control should not own the outer rounded shell',
  )
  assert.doesNotMatch(collapsedLabelRule, /border-radius:/)
  assert.doesNotMatch(collapsedActiveLabelRule, /border-(?:top|bottom)-right-radius:/)
})

test('tab group surfaces keep the default cursor', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const sidebarGroupHeaderRule = cssRule(stylesSource, '.tabs-sidebar__group-header')
  const sidebarGroupHeaderActiveRule = cssRule(stylesSource, '.tabs-sidebar__group-header:active')
  const sidebarGroupToggleRule = cssRule(stylesSource, '.tabs-sidebar__group-toggle')
  const horizontalGroupLabelRule = cssRule(stylesSource, '.tab-group-run__label')

  assert.match(sidebarGroupHeaderRule, /cursor:\s*default;/)
  assert.match(sidebarGroupHeaderActiveRule, /cursor:\s*default;/)
  assert.match(sidebarGroupToggleRule, /cursor:\s*default;/)
  assert.match(horizontalGroupLabelRule, /cursor:\s*default;/)
  assert.doesNotMatch(sidebarGroupHeaderRule, /cursor:\s*(?:grab|grabbing|pointer);/)
  assert.doesNotMatch(horizontalGroupLabelRule, /cursor:\s*pointer;/)
})

test('sidebar pressed surfaces are suppressed while dragging through another row', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(
    stylesSource,
    /\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\)\s+\.tabs-sidebar__tab:not\(\[data-active='true'\]\):active\s*\{/,
    'inactive sidebar tab pressed state should be gated by the sidebar drag state',
  )
  assert.match(
    stylesSource,
    /:root\.dark\s+\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\)\s+\.tabs-sidebar__tab:not\(\[data-active='true'\]\):active\s*\{/,
    'dark inactive sidebar tab pressed state should be gated by the sidebar drag state',
  )
})

test('sidebar group background is only exposed by active or drop-preview states', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const groupBackgroundRule = stylesSource.match(
    /\.tabs-sidebar__group-row\[data-active='true'\] > \.tabs-sidebar__group-background-span,[\s\S]*?\.tabs-sidebar__group-row--header\[data-runtime-pending-drop='true'\] > \.tabs-sidebar__group-background-span\s*\{[^}]*opacity:\s*1;/,
  )?.[0] ?? ''

  assert.ok(groupBackgroundRule, 'group background visible rule should exist')
  assert.doesNotMatch(
    groupBackgroundRule,
    /data-hovered|:hover|focus-within/,
    'plain hover/focus should not make an inactive group look selected',
  )
  assert.match(
    stylesSource,
    /\.tabs-sidebar\[data-tab-dragging='true'\] \.tabs-sidebar__group-row--header\[data-active='true'\]:not\(\[data-dragging='true'\]\):not\(\[data-pending-drop='true'\]\):not\(\[data-runtime-pending-drop='true'\]\) > \.tabs-sidebar__group-background-span\s*\{\s*opacity:\s*0;/,
    'dragging should hide the base active group background unless the group is the live drop preview',
  )
})

test('sidebar tabs activate on pointer down before entering visual drag state', () => {
  const source = readBrowserShellSource('src/renderer/features/tabs/hooks/use-sidebar-tab-drag-controller.ts')
  const flowSource = readBrowserShellSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  const selectTabStart = source.indexOf('const selectTabSynchronously = useCallback(')
  assert.notEqual(selectTabStart, -1, 'selectTabSynchronously should exist')
  const selectTabEnd = source.indexOf('const handleGroupTabPointerDown = useCallback(', selectTabStart)
  const selectTabSource = source.slice(selectTabStart, selectTabEnd)
  assert.match(
    selectTabSource,
    /presentTabSelection\(tabId\)[\s\S]*setActiveTab\(tabId, \{ \.\.\.options, forceFocus: true \}\)/,
    'sidebar pointer activation should paint the selected row before native activation',
  )
  assert.match(source, /if \(element\.dataset\.active !== next\) element\.dataset\.active = next/)

  const pointerDownHandlers = [
    'handleGroupTabPointerDown',
    'handleUngroupedTabPointerDown',
    'handlePinnedTabPointerDown',
  ]

  for (const handlerName of pointerDownHandlers) {
    const handlerStart = source.indexOf(`const ${handlerName} = useCallback(`)
    assert.notEqual(handlerStart, -1, `${handlerName} should exist`)
    const nextHandlerStart = source.indexOf('const handle', handlerStart + 1)
    const handlerSource = source.slice(
      handlerStart,
      nextHandlerStart === -1 ? source.indexOf('return {', handlerStart) : nextHandlerStart,
    )

    const activationIndexes = [
      handlerSource.indexOf('selectTabSynchronously(tab.tabId)'),
      handlerSource.indexOf('selectTabSynchronously(selection.tabId, selection.options)'),
    ].filter((index) => index >= 0)
    const dragStateIndex = handlerSource.indexOf('dragSessionRef.current = createPressedSidebarTabDragSession')
    assert.ok(activationIndexes.length > 0, `${handlerName} should activate the tab on pointer down`)
    assert.notEqual(dragStateIndex, -1, `${handlerName} should start a pending gesture session`)
    assert.ok(
      Math.min(...activationIndexes) < dragStateIndex,
      `${handlerName} should activate before it can enter the pending gesture state`,
    )
    assert.doesNotMatch(
      handlerSource,
      /setDraggingTabId\(/,
      `${handlerName} should not mark the tab visually dragging on pointer down`,
    )
    assert.doesNotMatch(
      handlerSource,
      /setDragSourceGroupPlaceholder\(/,
      `${handlerName} should not alter drag-source layout on pointer down`,
    )
  }

  const thresholdStart = flowSource.indexOf('// ----- Pressed: awaiting threshold to enter reordering or lifting ----')
  assert.notEqual(thresholdStart, -1, 'sidebar pointer flow should have a pressed threshold block')
  const thresholdEnd = flowSource.indexOf('void createSidebarDragPreviewSnapshot', thresholdStart)
  assert.notEqual(thresholdEnd, -1, 'sidebar pointer flow should have a post-threshold preview start')
  const thresholdSource = flowSource.slice(thresholdStart, thresholdEnd)
  assert.match(
    thresholdSource,
    /flushSync\(\(\) => \{[\s\S]*setDraggingTabId\(draggedTabId\)[\s\S]*setReorderingTabId\(draggedTabId\)[\s\S]*setRendererDragGhost\(initialGhost\)[\s\S]*\}\)/,
    'sidebar reordering should hide the source and show the drag ghost in one render',
  )
  assert.match(
    thresholdSource,
    /setDragSourceGroupPlaceholder\(current\.sourceGroupPlaceholder\)/,
    'sidebar grouped-tab placeholder should be applied only after the drag threshold is crossed',
  )
})
