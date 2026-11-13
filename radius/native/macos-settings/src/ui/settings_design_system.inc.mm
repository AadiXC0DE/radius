// Radius-owned AppKit settings primitives, reconstructed from the visible
// layout of Yab's installed settings. No Yab source or assets are used.
static const CGFloat RadiusSettingsSidebarWidth = 180.0;
// One continuous top area: native window buttons live over the sidebar,
// while the page and sidebar materials extend underneath the titlebar.
static const CGFloat RadiusSettingsChromeHeight = 52.0;
static const CGFloat RadiusSettingsSidebarTopInset = 36.0;
static const CGFloat RadiusSettingsPageInset = 20.0;
static const CGFloat RadiusSettingsGroupInset = 10.0;
static const CGFloat RadiusSettingsGroupRadius = 12.0;
static const CGFloat RadiusSettingsRowHeight = 44.0;
static const CGFloat RadiusSettingsCaptionedRowHeight = 54.0;

static NSString* RadiusSettingsCaption(NSDictionary* row) {
  id shows = DictionaryValue(row, @"showsDescription");
  if ([shows respondsToSelector:@selector(boolValue)]) return RowCaptionText(row);
  return NativeString(DictionaryValue(row, @"description"), @"");
}

@interface RadiusSettingsPageView : FlippedView
@end
@implementation RadiusSettingsPageView
- (BOOL)isOpaque {
  return YES;
}
- (void)drawRect:(NSRect)dirtyRect {
  [NSColor.controlBackgroundColor setFill];
  NSRectFill(NSIntersectionRect(dirtyRect, self.bounds));
}
- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];
  self.needsDisplay = YES;
}
@end

// Keep the coordinate system configurable for existing bottom-up pane renderers.
@interface RadiusSettingsGroupView : NSView
@property(nonatomic) BOOL flippedContent;
@end

@implementation RadiusSettingsGroupView
- (BOOL)isFlipped {
  return self.flippedContent;
}
- (void)drawRect:(NSRect)dirtyRect {
  [SettingsCardBackgroundColorForView(self) setFill];
  [[NSBezierPath bezierPathWithRoundedRect:self.bounds
                                   xRadius:RadiusSettingsGroupRadius
                                   yRadius:RadiusSettingsGroupRadius] fill];
  if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast) {
    [NSColor.separatorColor setStroke];
    [[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds, 0.5, 0.5)
                                     xRadius:RadiusSettingsGroupRadius
                                     yRadius:RadiusSettingsGroupRadius] stroke];
  }
}
- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];
  self.needsDisplay = YES;
}
@end

static RadiusSettingsGroupView* RadiusSettingsGroup(NSRect frame, BOOL flipped) {
  RadiusSettingsGroupView* group = [[RadiusSettingsGroupView alloc] initWithFrame:frame];
  group.flippedContent = flipped;
  return group;
}

// An accessibility group keeps each setting's label, help and control together.
@interface RadiusSettingsRowView : FlippedView
@end
@implementation RadiusSettingsRowView
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.accessibilityElement = YES;
    self.accessibilityRole = NSAccessibilityGroupRole;
  }
  return self;
}
@end

@interface RadiusSettingsDividerView : NSView
@end
@implementation RadiusSettingsDividerView
- (void)drawRect:(NSRect)dirtyRect {
  [[NSColor.labelColor colorWithAlphaComponent:0.06] setFill];
  NSRectFillUsingOperation(self.bounds, NSCompositingOperationSourceOver);
}
- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];
  self.needsDisplay = YES;
}
@end

@interface RadiusSettingsWindowDragView : NSView
@property(nonatomic) BOOL drawsPageBackground;
@end
@implementation RadiusSettingsWindowDragView
- (void)drawRect:(NSRect)dirtyRect {
  if (self.drawsPageBackground) {
    [NSColor.controlBackgroundColor setFill];
    NSRectFill(NSIntersectionRect(dirtyRect, self.bounds));
  }
}
- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];
  self.needsDisplay = YES;
}
- (BOOL)mouseDownCanMoveWindow {
  return YES;
}
- (void)mouseDown:(NSEvent*)event {
  [self.window performWindowDragWithEvent:event];
}
@end

// The page scrolls under this in-window material; it is not a second titlebar.
@interface RadiusSettingsPageChromeView : NSVisualEffectView
@end
@implementation RadiusSettingsPageChromeView
- (BOOL)isFlipped { return YES; }
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) { self.material = NSVisualEffectMaterialHeaderView; self.blendingMode = NSVisualEffectBlendingModeWithinWindow; self.state = NSVisualEffectStateFollowsWindowActiveState; }
  return self;
}
- (BOOL)mouseDownCanMoveWindow { return YES; }
- (void)mouseDown:(NSEvent*)event { [self.window performWindowDragWithEvent:event]; }
@end

// Owns its table/search delegates so it can also be embedded in panes that
// already have their own tables (providers, shortcuts, etc.).
@interface RadiusSettingsSidebarView : NSView <NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate>
@property(nonatomic, strong) RadiusSettingsSearchField* searchField;
@property(nonatomic, strong) NSTableView* tableView;
@property(nonatomic, strong) NSTextField* emptyLabel;
@property(nonatomic, copy) NSArray<NSDictionary*>* items;
@property(nonatomic, copy) NSArray<NSDictionary*>* visibleItems;
@property(nonatomic, copy) NSString* selectedPaneId;
@property(nonatomic, copy) void (^onSelect)(NSString* paneId);
@property(nonatomic) BOOL updatingSelection;
- (instancetype)initWithFrame:(NSRect)frame topInset:(CGFloat)topInset;
- (void)reloadItems;
- (void)synchronizeSelection;
@end

@implementation RadiusSettingsSidebarView
- (BOOL)isFlipped {
  return YES;
}
- (instancetype)initWithFrame:(NSRect)frame {
  return [self initWithFrame:frame topInset:0];
}
- (instancetype)initWithFrame:(NSRect)frame topInset:(CGFloat)topInset {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.wantsLayer = YES;
  self.items = @[];
  self.visibleItems = @[];
  NSVisualEffectView* material = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
  material.material = NSVisualEffectMaterialSidebar;
  material.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  material.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [self addSubview:material];
  if (topInset > 0) {
    NSView* dragArea = [[RadiusSettingsWindowDragView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, topInset)];
    dragArea.autoresizingMask = NSViewWidthSizable;
    [self addSubview:dragArea];
  }

  self.searchField = [[RadiusSettingsSearchField alloc] initWithFrame:NSMakeRect(10, topInset + 8, frame.size.width - 20, 32)];
  self.searchField.placeholderString = @"Search";
  self.searchField.accessibilityLabel = @"Search settings";
  self.searchField.font = [NSFont systemFontOfSize:13];
  self.searchField.delegate = self;
  self.searchField.autoresizingMask = NSViewWidthSizable;
  [self addSubview:self.searchField];

  NSScrollView* scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(10, topInset + 52, frame.size.width - 20, frame.size.height - topInset - 58)];
  scroll.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  scroll.drawsBackground = NO;
  scroll.hasVerticalScroller = YES;
  scroll.autohidesScrollers = YES;
  self.tableView = [[NSTableView alloc] initWithFrame:scroll.bounds];
  self.tableView.headerView = nil;
  self.tableView.backgroundColor = NSColor.clearColor;
  self.tableView.style = NSTableViewStylePlain;
  self.tableView.rowHeight = 28;
  self.tableView.intercellSpacing = NSMakeSize(0, 0);
  self.tableView.allowsEmptySelection = YES;
  self.tableView.allowsMultipleSelection = NO;
  self.tableView.accessibilityLabel = @"Settings pages";
  NSTableColumn* column = [[NSTableColumn alloc] initWithIdentifier:@"page"];
  column.width = scroll.bounds.size.width;
  [self.tableView addTableColumn:column];
  self.tableView.delegate = self;
  self.tableView.dataSource = self;
  scroll.documentView = self.tableView;
  [self addSubview:scroll];
  self.emptyLabel = [NSTextField wrappingLabelWithString:@"No matching settings"];
  self.emptyLabel.font = [NSFont systemFontOfSize:12];
  self.emptyLabel.textColor = NSColor.secondaryLabelColor;
  self.emptyLabel.frame = NSMakeRect(12, topInset + 52, frame.size.width - 24, 40);
  self.emptyLabel.hidden = YES;
  [self addSubview:self.emptyLabel];
  return self;
}
- (void)reloadItems {
  NSString* query = [self.searchField.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  self.visibleItems = [self.items filteredArrayUsingPredicate:[NSPredicate predicateWithBlock:^BOOL(NSDictionary* item, NSDictionary* bindings) {
    return query.length == 0 || [item[@"searchText"] localizedStandardContainsString:query];
  }]];
  self.updatingSelection = YES;
  [self.tableView reloadData];
  self.updatingSelection = NO;
  [self synchronizeSelection];
  self.emptyLabel.hidden = self.visibleItems.count > 0;
}
- (void)synchronizeSelection {
  self.updatingSelection = YES;
  NSUInteger index = [self.visibleItems indexOfObjectPassingTest:^BOOL(NSDictionary* item, NSUInteger idx, BOOL* stop) {
    return [item[@"paneId"] isEqualToString:self.selectedPaneId];
  }];
  if (index == NSNotFound) [self.tableView deselectAll:nil];
  else [self.tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:index] byExtendingSelection:NO];
  self.updatingSelection = NO;
  [self updateSelectionFonts];
}
- (NSInteger)numberOfRowsInTableView:(NSTableView*)tableView {
  return self.visibleItems.count;
}
- (CGFloat)topInsetForSidebarRow:(NSInteger)row {
  if (row <= 0 || self.searchField.stringValue.length > 0) return 0;
  NSString* group = self.visibleItems[(NSUInteger)row][@"group"] ?: @"main";
  NSString* previousGroup = self.visibleItems[(NSUInteger)row - 1][@"group"] ?: @"main";
  return [group isEqual:previousGroup] ? 0 : 12;
}
- (CGFloat)tableView:(NSTableView*)tableView heightOfRow:(NSInteger)row {
  return 28 + [self topInsetForSidebarRow:row];
}
- (NSTableRowView*)tableView:(NSTableView*)tableView rowViewForRow:(NSInteger)row {
  RadiusSettingsSidebarRowView* view = [[RadiusSettingsSidebarRowView alloc] init];
  view.topInset = [self topInsetForSidebarRow:row];
  return view;
}
- (void)updateSelectionFonts {
  for (NSInteger row = 0; row < (NSInteger)self.visibleItems.count; row++) {
    NSTableCellView* cell = [self.tableView viewAtColumn:0 row:row makeIfNecessary:NO];
    cell.textField.font = [NSFont systemFontOfSize:13 weight:row == self.tableView.selectedRow ? NSFontWeightSemibold : NSFontWeightRegular];
    cell.textField.textColor = NSColor.labelColor;
  }
}
- (NSView*)tableView:(NSTableView*)tableView viewForTableColumn:(NSTableColumn*)column row:(NSInteger)row {
  NSDictionary* item = self.visibleItems[(NSUInteger)row];
  CGFloat topInset = [self topInsetForSidebarRow:row];
  NSTableCellView* cell = [[RadiusSettingsSidebarCellView alloc] initWithFrame:NSMakeRect(0, 0, column.width, 28 + topInset)];
  RadiusSettingsIconView* icon = [[RadiusSettingsIconView alloc]
    initWithFrame:NSMakeRect(4, topInset + 2, 24, 24)
           paneId:item[@"paneId"]
           symbol:item[@"icon"]];
  [cell addSubview:icon];
  NSTextField* label = [NSTextField labelWithString:item[@"label"]];
  label.font = [NSFont systemFontOfSize:13];
  label.frame = NSMakeRect(34, topInset + 5, MAX(1, column.width - 38), 18);
  label.autoresizingMask = NSViewWidthSizable;
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  cell.textField = label;
  [cell addSubview:label];
  return cell;
}
- (void)tableViewSelectionDidChange:(NSNotification*)notification {
  NSInteger row = self.tableView.selectedRow;
  if (self.updatingSelection || row < 0 || row >= (NSInteger)self.visibleItems.count) return;
  self.selectedPaneId = self.visibleItems[(NSUInteger)row][@"paneId"];
  [self updateSelectionFonts];
  if (self.onSelect) self.onSelect(self.selectedPaneId);
}
- (void)controlTextDidChange:(NSNotification*)notification {
  [self reloadItems];
}
- (BOOL)control:(NSControl*)control textView:(NSTextView*)textView doCommandBySelector:(SEL)selector {
  if (selector == @selector(moveDown:) || selector == @selector(insertNewline:)) {
    if (self.visibleItems.count > 0) {
      [self.window makeFirstResponder:self.tableView];
      if (self.tableView.selectedRow < 0) [self.tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:0] byExtendingSelection:NO];
    }
    return YES;
  }
  if (selector == @selector(cancelOperation:)) {
    self.searchField.stringValue = @"";
    [self reloadItems];
    return YES;
  }
  return NO;
}
@end
