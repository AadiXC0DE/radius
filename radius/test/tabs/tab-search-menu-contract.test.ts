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
  assert.match(nativeSource, /fieldFrame\.size\.width =[\s\S]*MAX\(0, availableWidth - kTabSearchHorizontalInset \* 2\);/)
  assert.match(nativeSource, /NSWindow\* menuWindow = field\.window;[\s\S]*\[self\.headerView resizeSearchFieldToMenuWindow\];[\s\S]*\[menuWindow makeFirstResponder:field\];/)
  assert.match(nativeSource, /\[self selectFirstVisibleTabItem\];/)
  assert.match(nativeSource, /item\.view = view;/)
  assert.match(nativeSource, /self\.highlightLayer\.backgroundColor = NSColor\.controlAccentColor\.CGColor;/)
  assert.match(nativeSource, /constexpr CGFloat kTabRowHeight = 24\.0;/)
  assert.match(nativeSource, /constexpr CGFloat kTabRowIconTextGap = 6\.0;/)
  assert.match(nativeSource, /round\(\(kTabRowHeight - titleHeight\) \/ 2\.0\)/)
  assert.match(nativeSource, /kTabSearchVerticalInset = 2\.0;/)
  assert.match(nativeSource, /@implementation BSTabSearchCaretView[\s\S]*NSColor\.controlAccentColor[\s\S]*bezierPathWithRoundedRect:/)
  assert.match(nativeSource, /NSMakeRect\(caretX, caretY, 2\.0, caretHeight\)/)
  assert.match(nativeSource, /placeholderAttributedString = \[\[NSAttributedString alloc\][\s\S]*NSForegroundColorAttributeName : NSColor\.placeholderTextColor/)
  assert.match(nativeSource, /- \(NSTextView\*\)activeFieldEditor[\s\S]*field\.window\.firstResponder != editor[\s\S]*return nil;/)
  assert.match(nativeSource, /firstRectForCharacterRange:geometryRange actualRange:NULL/)
  assert.match(nativeSource, /editor[\s\S]*\? editor\.selectedRange[\s\S]*: NSMakeRange\(MIN\(self\.insertionLocation,/)
  assert.match(nativeSource, /\[field\.cell titleRectForBounds:field\.bounds\]/)
  assert.match(nativeSource, /editor\.insertionPointColor = NSColor\.clearColor;/)
  assert.match(nativeSource, /\[overlayContainer addSubview:indicator[\s\S]*positioned:NSWindowAbove/)
  assert.match(nativeSource, /\[self\.headerView updateInsertionIndicator\];/)
  assert.match(nativeSource, /Drive the blink explicitly in NSEventTrackingRunLoopMode/)
  assert.match(nativeSource, /NSTextViewDidChangeSelectionNotification/)
  assert.match(nativeSource, /fieldEditorSelectionDidChange:/)
  assert.match(nativeSource, /event\.type == NSEventTypeKeyDown[\s\S]*event\.keyCode == 125 \|\| event\.keyCode == 126/)
  assert.match(nativeSource, /event\.timestamp != self\.lastHandledArrowTimestamp[\s\S]*moveTabSelectionByDelta:event\.keyCode == 125 \? 1 : -1/)
  assert.match(nativeSource, /performSelector:@selector\(restoreSearchAfterMenuNavigation\)[\s\S]*NSEventTrackingRunLoopMode/)
  assert.match(nativeSource, /case 36:[\s\S]*\[strongHeader\.helper activateSelectedTab\];[\s\S]*return nil;/)
  assert.match(nativeSource, /doCommandBySelector:\(SEL\)commandSelector/)
  assert.match(nativeSource, /commandSelector == @selector\(insertNewline:\)[\s\S]*\[self activateSelectedTab\];[\s\S]*return YES;/)
  assert.match(nativeSource, /commandSelector == @selector\(moveDown:\)[\s\S]*\[self moveTabSelectionByDelta:1\];[\s\S]*return YES;/)
  assert.match(nativeSource, /commandSelector == @selector\(moveUp:\)[\s\S]*\[self moveTabSelectionByDelta:-1\];[\s\S]*return YES;/)
  assert.match(nativeSource, /\[strongHeader\.helper moveTabSelectionByDelta:1\];/)
  assert.match(nativeSource, /\[strongHeader\.helper moveTabSelectionByDelta:-1\];/)
  assert.match(nativeSource, /\[strongHeader\.helper keepSearchFieldActive\];/)
  assert.match(nativeSource, /NSTextView\* editor = \[strongHeader activeFieldEditor\];/)
  assert.match(nativeSource, /NSMutableArray<NSMenuItem\*>\* navigableItems;/)
  assert.match(nativeSource, /for \(NSMenuItem\* item in self\.navigableItems\)/)
  assert.match(nativeSource, /submenuParentHighlighted/)
  assert.match(nativeSource, /NSColor\.controlAccentColor colorWithAlphaComponent:0\.24/)
  assert.match(nativeSource, /NSColor\.unemphasizedSelectedTextColor/)
  assert.match(nativeSource, /\[item\.view isKindOfClass:\[BSTabSearchTabItemView class\]\]/)
  assert.match(nativeSource, /\[helper\.navigableItems addObject:showAllItem\];/)
  assert.match(nativeSource, /\[view installSubmenuArrow\];/)
  assert.match(nativeSource, /kTabSearchSubmenuItemsKey/)
  assert.match(nativeSource, /case 124:[\s\S]*\[strongHeader\.helper openSelectedSubmenu\]/)
  assert.match(nativeSource, /helper\.rootMenu = menu;/)
  assert.match(nativeSource, /BuildNativeTabSubmenuRowItem\(entry, helper, width\)/)
  assert.match(nativeSource, /BuildNativeRecentlyClosedSubmenuRowItem\(entry, helper, width\)/)
  assert.match(nativeSource, /item\.view = nil;/)
  assert.match(
    nativeSource,
    /if \(self\.submenuEntered\) \{[\s\S]*\[self moveSubmenuSelectionByDelta:delta\];/,
  )
  assert.match(nativeSource, /activateSelectedSubmenuItem/)
  assert.match(nativeSource, /selectSubmenuItem:firstEnabled/)
  assert.doesNotMatch(nativeSource, /postNativeMenuKeyCode/)
  assert.doesNotMatch(nativeSource, /nativeSubmenuAlignment/)
  assert.doesNotMatch(nativeSource, /forwardedMenuEvent/)
  assert.doesNotMatch(nativeSource, /keyboardSubmenu/)
  assert.match(nativeSource, /kTabSearchSubmenuRevealDelay = 0\.18/)
  assert.match(nativeSource, /scheduleSubmenuRevealForItem/)
  assert.match(
    nativeSource,
    /revealPendingSubmenu[\s\S]*showSubmenuPreviewForItem:item/,
  )
  assert.match(nativeSource, /NSWindowStyleMaskNonactivatingPanel/)
  assert.match(nativeSource, /NSVisualEffectMaterialMenu/)
  assert.doesNotMatch(nativeSource, /background\.layer\.borderWidth/)
  assert.doesNotMatch(nativeSource, /background\.layer\.borderColor/)
  assert.match(nativeSource, /panel\.hasShadow = NO/)
  assert.doesNotMatch(nativeSource, /\[panel invalidateShadow\]/)
  assert.match(nativeSource, /kTabSearchSubmenuShadowInset = 16\.0/)
  assert.match(nativeSource, /BSTabSearchSubmenuPanelContentView/)
  assert.match(nativeSource, /NSShadow\* shadow = \[\[NSShadow alloc\] init\]/)
  assert.match(nativeSource, /shadow\.shadowColor = \[NSColor\.blackColor colorWithAlphaComponent:0\.32\]/)
  assert.match(nativeSource, /shadow\.shadowBlurRadius = 12\.0/)
  assert.match(nativeSource, /bezierPathWithRoundedRect:self\.shadowFrame/)
  assert.doesNotMatch(nativeSource, /shadowHost\.layer\.shadowPath/)
  assert.doesNotMatch(nativeSource, /NSMenuItemCell/)
  assert.match(nativeSource, /BSTabSearchSubmenuRowView/)
  assert.match(nativeSource, /kTabRowIconSize[\s\S]*titleWidth/)
  assert.match(nativeSource, /panel\.ignoresMouseEvents = NO/)
  assert.match(nativeSource, /\[rootMenuWindow addChildWindow:panel ordered:NSWindowAbove\]/)
  assert.match(nativeSource, /submenu-preview shown/)
  assert.match(
    nativeSource,
    /commandSelector == @selector\(insertNewline:\)[\s\S]*\[self activateSelectedTab\];/,
  )
  assert.match(nativeSource, /case 36:[\s\S]*\[strongHeader\.helper activateSelectedTab\];/)
  assert.match(nativeSource, /BOOL childOwnsSelection = isPreviewParent && self\.submenuEntered/)
  assert.match(nativeSource, /view\.highlighted = isSelected && !childOwnsSelection/)
  assert.match(nativeSource, /view\.submenuParentHighlighted = isSelected && childOwnsSelection/)
  assert.match(
    nativeSource,
    /self\.selectedSubmenuItem = item;[\s\S]*\[self updateRootHighlightAppearance\];[\s\S]*\[self updateSubmenuHighlightAppearance\];/,
  )
  assert.match(nativeSource, /hoveredSubmenuItem/)
  assert.match(
    nativeSource,
    /- \(void\)mouseEntered:\(NSEvent\*\)event \{\s*\[self\.helper hoverSubmenuItem:self\.menuItem\];/,
  )
  assert.match(
    nativeSource,
    /- \(void\)mouseExited:\(NSEvent\*\)event \{\s*\[self\.helper clearHoveredSubmenuItem:self\.menuItem\];/,
  )
  assert.doesNotMatch(
    nativeSource,
    /- \(void\)mouseEntered:\(NSEvent\*\)event \{\s*\[self\.helper selectSubmenuItem:/,
  )
  assert.doesNotMatch(nativeSource, /self\.submenuEntered = item != nil/)
  assert.match(
    nativeSource,
    /NSMenuItem\* highlightedItem =[\s\S]*self\.submenuEntered \? self\.selectedSubmenuItem : self\.hoveredSubmenuItem/,
  )
  assert.match(nativeSource, /row\.highlighted = row\.menuItem == highlightedItem/)
  assert.match(nativeSource, /\[self\.helper activateSubmenuItem:self\.menuItem\];/)
  assert.match(nativeSource, /updateSubmenuHoverAtScreenPoint:/)
  assert.match(nativeSource, /activateSubmenuItemAtScreenPoint:/)
  assert.match(
    nativeSource,
    /NSEventMaskLeftMouseDown \| NSEventMaskLeftMouseUp/,
  )
  assert.match(nativeSource, /NSPoint screenPoint = NSEvent\.mouseLocation;/)
  assert.match(nativeSource, /\[contentView hitTest:windowPoint\]/)
  assert.match(nativeSource, /submenuPointerTrackingTimer/)
  assert.match(nativeSource, /timerWithTimeInterval:\(1\.0 \/ 60\.0\)/)
  assert.match(nativeSource, /forMode:NSEventTrackingRunLoopMode/)
  assert.match(nativeSource, /\[self updateSubmenuHoverAtScreenPoint:NSEvent\.mouseLocation\];/)
  assert.match(nativeSource, /\[self startSubmenuPointerTracking\];/)
  assert.match(nativeSource, /\[self stopSubmenuPointerTracking\];/)
  assert.match(nativeSource, /\[NSEvent removeMonitor:pointerMonitor\];/)
  assert.match(nativeSource, /scrollView\.hasVerticalScroller = contentHeight > menuHeight;/)
  assert.doesNotMatch(nativeSource, /scrollView\.hasVerticalScroller = contentHeight > panelHeight;/)
  assert.match(nativeSource, /RADIUS_TAB_SEARCH_DEBUG/)
  assert.match(nativeSource, /RADIUS_TAB_SEARCH_DEBUG_FILE/)
  assert.match(nativeSource, /@"\/tmp\/radius-tab-search\.log"/)
  assert.match(nativeSource, /TabSearchDebugLog\(\[NSString[\s\S]*@"move-root delta=/)
  assert.match(nativeSource, /@"enter-child items=%lu panelVisible=%d"/)
  assert.match(
    nativeSource,
    /NSInteger keyCode =[\s\S]*event\.type == NSEventTypeKeyDown \? \(NSInteger\)event\.keyCode : -1;/,
  )
  assert.match(nativeSource, /\[helper\.navigableItems addObject:recentItem\];/)
  assert.match(nativeSource, /\[helper\.navigableItems addObject:historyItem\];/)
  assert.match(nativeSource, /\[helper\.navigableItems addObject:bookmarksItem\];/)
  assert.match(nativeSource, /\[item\.target performSelector:item\.action withObject:item\];/)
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

test('tab search preserves chrome focus when keyboard selection switches tabs', () => {
  const componentSource = source('src/renderer/features/tabs/components/tab-search-button.tsx')
  const mainSource = source('src/main/features/tabs/tab-search.ts')

  assert.match(
    componentSource,
    /selectTab: \(tabId\) => onSelectTab\(tabId, \{ focus: 'preserve' \}\)/,
  )
  assert.match(
    mainSource,
    /if \(intent\.action === 'select' && !sender\.isDestroyed\(\)\) \{\s*sender\.focus\(\)/,
  )
})
