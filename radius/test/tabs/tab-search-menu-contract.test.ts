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
