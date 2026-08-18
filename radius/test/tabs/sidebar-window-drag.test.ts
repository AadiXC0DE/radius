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

test('tabs sidebar scroll body opts out of window dragging so wheel scrolling works over gaps', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const sidebarRule = cssRule(stylesSource, '.tabs-sidebar')
  const headerRule = cssRule(stylesSource, '.tabs-sidebar__header')
  const scrollAreaRule = cssRule(stylesSource, '.tabs-sidebar__scroll-area')
  const tabRule = cssRule(stylesSource, '.tabs-sidebar__tab')
  const pinnedTabRule = cssRule(stylesSource, '.tabs-sidebar__pinned-tab')
  const footerItemRule = cssRule(stylesSource, '.tabs-sidebar__footer-item')
  const resizeHandleRule = cssRule(stylesSource, '.tabs-sidebar__resize-handle')

  assert.match(sidebarRule, /-webkit-app-region:\s*drag;/)
  assert.match(headerRule, /-webkit-app-region:\s*drag;/)
  assert.match(scrollAreaRule, /-webkit-app-region:\s*no-drag;/)
  assert.match(tabRule, /-webkit-app-region:\s*no-drag;/)
  assert.match(pinnedTabRule, /-webkit-app-region:\s*no-drag;/)
  assert.match(footerItemRule, /-webkit-app-region:\s*no-drag;/)
  assert.match(resizeHandleRule, /-webkit-app-region:\s*no-drag;/)
})

test('tabs sidebar background hands off drag gestures to native window drag', () => {
  const sidebarSource = readBrowserShellSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')

  assert.match(sidebarSource, /useDragOrClick\(/)
  assert.match(sidebarSource, /beginWindowDrag\(\{\s*screenX,\s*screenY\s*\}\)/)
  assert.match(sidebarSource, /onPointerDown=\{handleSidebarPointerDown\}/)
  assert.match(sidebarSource, /SIDEBAR_WINDOW_DRAG_INTERACTIVE_SELECTOR/)
  assert.match(sidebarSource, /\.tabs-sidebar__tab/)
  assert.match(sidebarSource, /\.tabs-sidebar__pinned-tab/)
  assert.match(sidebarSource, /\.tabs-sidebar__group-header/)
  assert.match(sidebarSource, /\.tabs-sidebar__resize-handle/)
})

test('tabs sidebar new tab footer is inline until overflowing tabs hide it', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')
  const sidebarSource = readBrowserShellSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const footerRule = cssRule(stylesSource, '.tabs-sidebar__footer')
  const footerDividerRule = cssRule(stylesSource, '.tabs-sidebar__footer::before')
  const dockedFooterRule = cssRule(
    stylesSource,
    ".tabs-sidebar[data-normal-tabs-scrolled-under-footer='true'] .tabs-sidebar__footer",
  )
  const scrolledFooterRule = cssRule(
    stylesSource,
    ".tabs-sidebar[data-normal-tabs-scrolled-under-footer='true'] .tabs-sidebar__footer::before",
  )

  assert.match(footerRule, /position:\s*relative;/)
  assert.match(footerRule, /flex-shrink:\s*0;/)
  assert.match(footerRule, /background:\s*transparent;/)
  assert.match(footerDividerRule, /top:\s*0;/)
  assert.match(footerDividerRule, /height:\s*1px;/)
  assert.match(footerDividerRule, /background:\s*transparent;/)
  assert.doesNotMatch(stylesSource, /--tabs-sidebar-footer-background/)
  assert.doesNotMatch(dockedFooterRule, /background:/)
  assert.match(dockedFooterRule, /padding-top:\s*4px;/)
  assert.match(scrolledFooterRule, /background:\s*color-mix/)
  assert.match(
    sidebarSource,
    /data-normal-tabs-scrolled-under-footer=\{normalTabsScrolledUnderFooter \? 'true' : 'false'\}/,
  )
  assert.match(
    sidebarSource,
    /<ul ref=\{stripRef\} className="tabs-sidebar__list">[\s\S]*?<\/ul>\s*\{normalTabsScrolledUnderFooter \? null : \(\s*<TabsSidebarFooter footerRef=\{setFooterElement\} onNewTab=\{handleNewTab\} \/>/,
  )
  assert.match(
    sidebarSource,
    /\{normalTabsScrolledUnderFooter \? \(\s*<TabsSidebarFooter footerRef=\{setFooterElement\} onNewTab=\{handleNewTab\} \/>\s*\) : null\}/,
  )
  assert.match(
    sidebarSource,
    /omitFooterRuntimeTransform\(rawRuntimeCommand, normalTabsScrolledUnderFooter\)/,
  )
  assert.match(
    sidebarSource,
    /enabled:\s*!sidebarMotionSuppressed && !normalTabsScrolledUnderFooter/,
  )
})
