#pragma mark - Rendering: Shortcuts

- (NSDictionary*)shortcutsDataForPane:(NSDictionary*)pane {
  return NativeDictionary(DictionaryValue(pane, @"shortcuts")) ?: @{};
}

- (NSArray<NSDictionary*>*)shortcutCommandsForPane:(NSDictionary*)pane {
  return NativeArray(DictionaryValue([self shortcutsDataForPane:pane], @"commands")) ?: @[];
}

- (NSDictionary*)shortcutCommandById:(NSString*)commandId pane:(NSDictionary*)pane {
  for (NSDictionary* command in [self shortcutCommandsForPane:pane]) {
    if ([NativeString(DictionaryValue(command, @"id"), @"") isEqualToString:commandId]) {
      return command;
    }
  }
  return nil;
}

- (NSString*)resolvedSelectedShortcutCommandIdForPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* commands = [self shortcutCommandsForPane:pane];
  if (commands.count == 0) return @"";
  if (self.selectedShortcutCommandId.length > 0 && [self shortcutCommandById:self.selectedShortcutCommandId pane:pane]) {
    return self.selectedShortcutCommandId;
  }
  NSString* snapshotSelected = NativeString(DictionaryValue([self shortcutsDataForPane:pane], @"selectedCommandId"), @"");
  if (snapshotSelected.length > 0 && [self shortcutCommandById:snapshotSelected pane:pane]) {
    self.selectedShortcutCommandId = snapshotSelected;
    return snapshotSelected;
  }
  self.selectedShortcutCommandId = NativeString(DictionaryValue(commands.firstObject, @"id"), @"");
  return self.selectedShortcutCommandId;
}

- (void)renderShortcutsPane:(NSDictionary*)pane {
  NSDictionary* data = [self shortcutsDataForPane:pane];
  NSArray<NSDictionary*>* commands = [self shortcutCommandsForPane:pane];
  NSArray<NSDictionary*>* categories = NativeArray(DictionaryValue(data, @"categories")) ?: @[];
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  CGFloat sidePadding = 66.0;
  CGFloat rightPadding = 56.0;
  CGFloat topY = 20.0;
  CGFloat searchHeight = 24.0;
  CGFloat searchWidth = 396.0;
  CGFloat listWidth = 267.0;
  CGFloat gutter = 20.0;
  CGFloat detailX = sidePadding + listWidth + gutter;
  CGFloat detailWidth = paneWidth - detailX - rightPadding;

  NSString* selectedCategory = self.selectedShortcutCategory.length > 0 ? self.selectedShortcutCategory : @"all";
  NSString* query = [self.shortcutSearchQuery ?: @"" stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].lowercaseString;
  NSString* selectedCommandId = [self resolvedSelectedShortcutCommandIdForPane:pane];
  NSDictionary* selectedCommand = [self shortcutCommandById:selectedCommandId pane:pane] ?: commands.firstObject;
  BOOL selectedCommandVisible = YES;
  if (selectedCommand) {
    NSString* commandCategory = NativeString(DictionaryValue(selectedCommand, @"category"), @"");
    selectedCommandVisible = [selectedCategory isEqualToString:@"all"] || [selectedCategory isEqualToString:commandCategory];
    if (selectedCommandVisible && query.length > 0) {
      NSString* haystack = [NSString stringWithFormat:@"%@ %@",
        NativeString(DictionaryValue(selectedCommand, @"label"), @""),
        NativeString(DictionaryValue(selectedCommand, @"description"), @"")]
                             .lowercaseString;
      selectedCommandVisible = [haystack rangeOfString:query].location != NSNotFound;
    }
  }
  if (!selectedCommandVisible) {
    selectedCommand = nil;
    for (NSDictionary* command in commands) {
      NSString* commandCategory = NativeString(DictionaryValue(command, @"category"), @"");
      if (![selectedCategory isEqualToString:@"all"] && ![selectedCategory isEqualToString:commandCategory]) continue;
      if (query.length > 0) {
        NSString* haystack = [NSString stringWithFormat:@"%@ %@",
          NativeString(DictionaryValue(command, @"label"), @""),
          NativeString(DictionaryValue(command, @"description"), @"")]
                               .lowercaseString;
        if ([haystack rangeOfString:query].location == NSNotFound) continue;
      }
      selectedCommand = command;
      break;
    }
    if (!selectedCommand) selectedCommand = commands.firstObject;
  }
  selectedCommandId = NativeString(DictionaryValue(selectedCommand, @"id"), selectedCommandId);
  self.selectedShortcutCommandId = selectedCommandId;

  NSSearchField* search = [[NSSearchField alloc] initWithFrame:NSMakeRect(sidePadding, topY, searchWidth, searchHeight)];
  search.placeholderString = @"Search";
  search.font = [NSFont systemFontOfSize:13];
  search.delegate = self;
  search.stringValue = self.shortcutSearchQuery ?: @"";
  search.sendsSearchStringImmediately = YES;
  self.shortcutSearchField = search;
  [self.paneContainer addSubview:search];

  NSButton* filter = [NSButton buttonWithTitle:@"" target:self action:@selector(showShortcutCategoryMenu:)];
  filter.bordered = NO;
  if (@available(macOS 11.0, *)) {
    NSImage* filterImage = [NSImage imageWithSystemSymbolName:@"line.3.horizontal.decrease" accessibilityDescription:@"Filter shortcuts"];
    if (@available(macOS 12.0, *)) {
      NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:12.0 weight:NSFontWeightRegular];
      filterImage = [filterImage imageWithSymbolConfiguration:config] ?: filterImage;
    }
    filter.image = filterImage;
    filter.imagePosition = NSImageOnly;
    filter.contentTintColor = NSColor.secondaryLabelColor;
  } else {
    filter.title = @"≡";
  }
  filter.frame = NSMakeRect(sidePadding + searchWidth + 12.0, topY - 1.0, 26.0, 26.0);
  [self.paneContainer addSubview:filter];

  NSButton* overflow = [NSButton buttonWithTitle:@"" target:self action:@selector(showShortcutOverflowMenu:)];
  overflow.bordered = NO;
  if (@available(macOS 11.0, *)) {
    NSImage* overflowImage = [NSImage imageWithSystemSymbolName:@"ellipsis" accessibilityDescription:@"More shortcuts options"];
    if (@available(macOS 12.0, *)) {
      NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:13.0 weight:NSFontWeightMedium];
      overflowImage = [overflowImage imageWithSymbolConfiguration:config] ?: overflowImage;
    }
    overflow.image = overflowImage;
    overflow.imagePosition = NSImageOnly;
    overflow.contentTintColor = NSColor.secondaryLabelColor;
  } else {
    overflow.title = @"…";
    overflow.font = [NSFont systemFontOfSize:18 weight:NSFontWeightMedium];
  }
  CGFloat overflowX = sidePadding + searchWidth + 50.0;
  overflow.frame = NSMakeRect(overflowX, topY - 1.0, 30.0, 26.0);
  [self.paneContainer addSubview:overflow];

  CGFloat listY = topY + 38.0;
  CGFloat paneHeight = MAX(330.0, self.scrollView.contentSize.height);
  CGFloat listHeight = MIN(262.0, MAX(210.0, paneHeight - listY - 12.0));
  NSView* listBackground = [[NSView alloc] initWithFrame:NSMakeRect(sidePadding, listY, listWidth, listHeight)];
  listBackground.wantsLayer = YES;
  listBackground.layer.cornerRadius = 5.0;
  listBackground.layer.borderWidth = 1.0;
  listBackground.layer.borderColor = [[NSColor separatorColor] colorWithAlphaComponent:0.12].CGColor;
  listBackground.layer.backgroundColor = [[NSColor controlBackgroundColor] colorWithAlphaComponent:0.18].CGColor;
  [self.paneContainer addSubview:listBackground];

  NSScrollView* listScroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(sidePadding, listY, listWidth, listHeight)];
  listScroll.borderType = NSNoBorder;
  listScroll.focusRingType = NSFocusRingTypeNone;
  listScroll.hasVerticalScroller = YES;
  listScroll.autohidesScrollers = YES;
  listScroll.scrollerStyle = NSScrollerStyleOverlay;
  listScroll.drawsBackground = NO;
  ShortcutListView* listDoc = [[ShortcutListView alloc] initWithFrame:NSMakeRect(0, 0, listWidth, listHeight)];
  listDoc.navigationDelegate = self;
  listScroll.documentView = listDoc;
  self.shortcutListView = listDoc;
  [self.paneContainer addSubview:listScroll];

  NSMutableDictionary<NSString*, NSString*>* categoryLabels = [NSMutableDictionary dictionary];
  for (NSDictionary* category in categories) {
    NSString* categoryId = NativeString(DictionaryValue(category, @"id"), @"");
    if (categoryId.length > 0) {
      categoryLabels[categoryId] = NativeString(DictionaryValue(category, @"label"), categoryId);
    }
  }

  CGFloat y = 12.0;
  BOOL hasSelectedRowRect = NO;
  NSRect selectedRowRect = NSZeroRect;
  NSArray<NSString*>* orderedCategories = @[ @"sol", @"file", @"edit", @"view", @"tabs", @"bookmarks", @"history", @"extensions", @"profiles", @"window", @"developer", @"help" ];
  for (NSString* categoryId in orderedCategories) {
    if (![selectedCategory isEqualToString:@"all"] && ![selectedCategory isEqualToString:categoryId]) continue;
    NSMutableArray<NSDictionary*>* rows = [NSMutableArray array];
    for (NSDictionary* command in commands) {
      NSString* commandCategory = NativeString(DictionaryValue(command, @"category"), @"");
      if (![commandCategory isEqualToString:categoryId]) continue;
      if (query.length > 0) {
        NSString* haystack = [NSString stringWithFormat:@"%@ %@",
          NativeString(DictionaryValue(command, @"label"), @""),
          NativeString(DictionaryValue(command, @"description"), @"")]
                               .lowercaseString;
        if ([haystack rangeOfString:query].location == NSNotFound) continue;
      }
      [rows addObject:command];
    }
    if (rows.count == 0) continue;

    NSTextField* header = ShortcutListLabel(categoryLabels[categoryId] ?: [categoryId capitalizedString]);
    header.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
    header.textColor = [NSColor tertiaryLabelColor];
    header.frame = NSMakeRect(10.0, y, listWidth - 20.0, 16.0);
    [listDoc addSubview:header];
    y += 22.0;

    const CGFloat rowHeight = 36.0;
    for (NSDictionary* command in rows) {
      NSString* commandId = NativeString(DictionaryValue(command, @"id"), @"");
      BOOL selected = [commandId isEqualToString:selectedCommandId];
      NSButton* row = [NSButton buttonWithTitle:@"" target:self action:@selector(selectShortcutCommandFromButton:)];
      row.bordered = NO;
      row.wantsLayer = YES;
      row.layer.cornerRadius = 0.0;
      row.layer.backgroundColor = selected ? [NSColor controlAccentColor].CGColor : NSColor.clearColor.CGColor;
      row.frame = NSMakeRect(0.0, y, listWidth, rowHeight);
      if (selected) {
        hasSelectedRowRect = YES;
        selectedRowRect = row.frame;
      }
      objc_setAssociatedObject(row, kActionPayloadKey, commandId, OBJC_ASSOCIATION_COPY_NONATOMIC);
      [listDoc addSubview:row];

      NSArray* conflicts = NativeArray(DictionaryValue(command, @"conflicts")) ?: @[];
      BOOL hasConflicts = conflicts.count > 0;
      CGFloat labelX = 12.0;

      NSTextField* label = ShortcutListLabel(NativeString(DictionaryValue(command, @"label"), @""));
      label.font = [NSFont systemFontOfSize:13];
      label.textColor = selected ? NSColor.whiteColor : NSColor.labelColor;
      CGFloat warningX = 0.0;
      CGFloat labelWidth = listWidth - labelX - 112.0;
      if (hasConflicts) {
        NSDictionary* labelAttributes = @{NSFontAttributeName : label.font};
        CGFloat textWidth = [label.stringValue sizeWithAttributes:labelAttributes].width;
        warningX = MIN(labelX + ceil(textWidth) + 7.0, listWidth - 94.0);
        labelWidth = MAX(20.0, warningX - labelX - 5.0);
      }
      label.frame = NSMakeRect(labelX, y + 9.0, labelWidth, 18.0);
      [listDoc addSubview:label];

      if (hasConflicts) {
        if (@available(macOS 11.0, *)) {
          NSImage* warningImage = [NSImage imageWithSystemSymbolName:@"exclamationmark.triangle.fill" accessibilityDescription:@"Shortcut conflict"];
          if (@available(macOS 12.0, *)) {
            NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:12.0 weight:NSFontWeightSemibold];
            warningImage = [warningImage imageWithSymbolConfiguration:config] ?: warningImage;
          }
          NSImageView* warning = [[ClickThroughImageView alloc] initWithFrame:NSMakeRect(warningX, y + 11.0, 13.0, 13.0)];
          warning.image = warningImage;
          warning.imageScaling = NSImageScaleProportionallyDown;
          warning.contentTintColor = selected ? NSColor.whiteColor : NSColor.systemOrangeColor;
          [listDoc addSubview:warning];
        } else {
          NSTextField* warning = ShortcutListLabel(@"⚠");
          warning.font = [NSFont systemFontOfSize:12 weight:NSFontWeightSemibold];
          warning.textColor = selected ? NSColor.whiteColor : NSColor.systemOrangeColor;
          warning.alignment = NSTextAlignmentRight;
          warning.frame = NSMakeRect(warningX - 1.0, y + 9.0, 16.0, 18.0);
          [listDoc addSubview:warning];
        }
      }

      NSString* display = NativeString(DictionaryValue(command, @"display"), @"");
      NSTextField* shortcut = ShortcutListLabel(display);
      shortcut.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
      shortcut.textColor = selected ? NSColor.whiteColor : NSColor.secondaryLabelColor;
      shortcut.alignment = NSTextAlignmentRight;
      shortcut.frame = NSMakeRect(listWidth - 76.0, y + 9.0, 64.0, 18.0);
      [listDoc addSubview:shortcut];

      y += rowHeight;
    }
  }
  [listDoc setFrameSize:NSMakeSize(listWidth, MAX(y + 8.0, listHeight))];
  if (hasSelectedRowRect) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [listDoc scrollRectToVisible:selectedRowRect];
    });
  }

  CGFloat detailY = listY + 4.0;
  NSTextField* title = [NSTextField labelWithString:NativeString(DictionaryValue(selectedCommand, @"label"), @"Shortcut")];
  title.font = [NSFont systemFontOfSize:19 weight:NSFontWeightBold];
  title.textColor = NSColor.labelColor;
  title.frame = NSMakeRect(detailX, detailY, detailWidth - 34.0, 24.0);
  [self.paneContainer addSubview:title];

  NSButton* gear = [NSButton buttonWithTitle:@"" target:self action:@selector(showShortcutConflictPolicyMenu:)];
  gear.bordered = NO;
  if (@available(macOS 11.0, *)) {
    NSImage* gearImage = [NSImage imageWithSystemSymbolName:@"gearshape.fill" accessibilityDescription:@"Shortcut conflict behavior"];
    if (@available(macOS 12.0, *)) {
      NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:14.0 weight:NSFontWeightRegular];
      gearImage = [gearImage imageWithSymbolConfiguration:config] ?: gearImage;
    }
    gear.image = gearImage;
    gear.imagePosition = NSImageOnly;
    gear.contentTintColor = NSColor.tertiaryLabelColor;
  } else {
    gear.title = @"⚙";
    gear.font = [NSFont systemFontOfSize:16 weight:NSFontWeightMedium];
  }
  gear.enabled = [DictionaryValue(selectedCommand, @"remappable") respondsToSelector:@selector(boolValue)]
                   ? [DictionaryValue(selectedCommand, @"remappable") boolValue]
                   : YES;
  gear.frame = NSMakeRect(overflowX + 1.0, detailY - 2.0, 28.0, 28.0);
  [self.paneContainer addSubview:gear];
  detailY += 38.0;

  NSTextField* description = [NSTextField wrappingLabelWithString:NativeString(DictionaryValue(selectedCommand, @"description"), @"")];
  description.font = [NSFont systemFontOfSize:12.5];
  description.textColor = NSColor.labelColor;
  description.frame = NSMakeRect(detailX, detailY, detailWidth, 20.0);
  [self.paneContainer addSubview:description];
  detailY += 30.0;

  ShortcutRecorderControl* recorder = [[ShortcutRecorderControl alloc] initWithFrame:NSMakeRect(detailX, detailY, detailWidth, 28.0)];
  recorder.commandId = selectedCommandId;
  recorder.title = NativeString(DictionaryValue(selectedCommand, @"display"), @"");
  if (recorder.title.length == 0) recorder.title = @"Unassigned";
  recorder.bordered = NO;
  recorder.focusRingType = NSFocusRingTypeNone;
  recorder.font = [NSFont systemFontOfSize:14 weight:NSFontWeightSemibold];
  recorder.enabled = [DictionaryValue(selectedCommand, @"remappable") respondsToSelector:@selector(boolValue)]
                       ? [DictionaryValue(selectedCommand, @"remappable") boolValue]
                       : YES;
  id acceleratorValue = DictionaryValue(selectedCommand, @"accelerator");
  id defaultAcceleratorValue = DictionaryValue(selectedCommand, @"defaultAccelerator");
  NSString* accelerator = [acceleratorValue isKindOfClass:[NSString class]] ? (NSString*)acceleratorValue : nil;
  NSString* defaultAccelerator = [defaultAcceleratorValue isKindOfClass:[NSString class]] ? (NSString*)defaultAcceleratorValue : nil;
  BOOL acceleratorOverridden = (accelerator == nil) != (defaultAccelerator == nil);
  if (!acceleratorOverridden && accelerator && defaultAccelerator) {
    acceleratorOverridden = ![accelerator isEqualToString:defaultAccelerator];
  }
  recorder.canResetShortcut = recorder.enabled && acceleratorOverridden;
  recorder.toolTip = recorder.canResetShortcut ? @"Reset shortcut" : @"Record shortcut";
  [self.paneContainer addSubview:recorder];
  detailY += 42.0;

  NSArray* selectedConflicts = NativeArray(DictionaryValue(selectedCommand, @"conflicts")) ?: @[];
  if (selectedConflicts.count > 0) {
    NSMutableArray<NSString*>* labels = [NSMutableArray array];
    for (NSDictionary* conflict in selectedConflicts) {
      [labels addObject:NativeString(DictionaryValue(conflict, @"label"), @"another shortcut")];
    }
    NSTextField* conflictLabel = [NSTextField wrappingLabelWithString:[NSString stringWithFormat:@"This shortcut conflicts with %@.", [labels componentsJoinedByString:@", "]]];
    conflictLabel.font = [NSFont systemFontOfSize:12];
    conflictLabel.textColor = NSColor.systemRedColor;
    conflictLabel.frame = NSMakeRect(detailX, detailY, detailWidth, 46.0);
    [self.paneContainer addSubview:conflictLabel];
    detailY += 54.0;
  }

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, MAX(paneHeight, listY + listHeight + 12.0))];
}
