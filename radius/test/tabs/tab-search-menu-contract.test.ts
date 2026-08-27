import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = process.cwd()

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('Cmd+Shift+A tab search keeps its search field while split-with-tab stays compact', () => {
  const nativeSource = source('native/macos-tab-search-popover/src/tab_search_popover_bridge.mm')

  assert.match(nativeSource, /helper\.searchEnabled = !splitMenu;/)
  assert.match(nativeSource, /BSTabSearchHeaderView\* header = nil;[\s\S]*if \(helper\.searchEnabled\) \{[\s\S]*headerWithWidth:/)
  assert.match(nativeSource, /- \(void\)resizeSearchFieldToMenuWindow \{/)
  assert.match(nativeSource, /NSWidth\(contentView\.bounds\) - NSMinX\(frameInContent\)/)
  assert.match(nativeSource, /fieldFrame\.size\.width = MAX\(0, availableWidth - kHorizontalInset \* 2\);/)
  assert.match(nativeSource, /NSWindow\* menuWindow = field\.window;[\s\S]*\[self\.headerView resizeSearchFieldToMenuWindow\];[\s\S]*\[menuWindow makeFirstResponder:field\];/)
  assert.match(nativeSource, /\[self primeInitialHighlightIfNeeded\];/)
  assert.match(nativeSource, /\[self primeInitialHighlightIfNeeded\];[\s\S]*\[menuWindow makeFirstResponder:field\];[\s\S]*\[field selectText:nil\];/)
  assert.match(nativeSource, /if \(self\.didPrimeInitialHighlight\) return;/)
  assert.match(nativeSource, /objc_getAssociatedObject\(\s*menu\.highlightedItem, kTabSearchMenuPayloadKey\)/)
  assert.match(nativeSource, /NSSelectorFromString\(@"highlightItem:"\)/)
  assert.match(nativeSource, /reinterpret_cast<HighlightItem>\(objc_msgSend\)/)
  assert.match(nativeSource, /helper\.defaultVisibleOpenTabCount = visibleOpenTabCount;/)
  assert.match(nativeSource, /for \(NSUInteger index = 0; index < entries\.count; index\+\+\) \{[\s\S]*item\.hidden = index >= visibleOpenTabCount;/)
  assert.match(nativeSource, /BOOL showAllHidden =[\s\S]*hasQuery \|\| self\.tabItems\.count <= self\.defaultVisibleOpenTabCount;/)
  assert.match(nativeSource, /self\.showAllOpenTabsItem\.hidden = showAllHidden;/)
  assert.match(nativeSource, /self\.emptyStateItem\.hidden = !hasQuery \|\| visibleCount > 0;/)
})

test('split-with-tab menu caps visible tab targets behind Show More', () => {
  const nativeSource = source('native/macos-tab-search-popover/src/tab_search_popover_bridge.mm')

  assert.match(nativeSource, /const NSUInteger kVisibleSplitTabs = 12;/)
  assert.match(nativeSource, /NSUInteger visibleOpenTabCount = splitMenu[\s\S]*\? MIN\(entries\.count, kVisibleSplitTabs\)[\s\S]*: MIN\(entries\.count, kVisibleOpenTabs\);/)
  assert.match(nativeSource, /if \(entries\.count > visibleOpenTabCount\) \{[\s\S]*NSString\* showMoreTitle = splitMenu \? @"Show More" : @"Show All";[\s\S]*BuildTabSubmenuItem\(showMoreTitle, @"ellipsis", hiddenOpenTabs, helper,/)
})
