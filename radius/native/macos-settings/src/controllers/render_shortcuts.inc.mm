#pragma mark - Rendering: Shortcuts

// Normalize macOS glyphs and Electron aliases for exact key-chord search.
static NSString* RadiusSettingsNormalizedKeyQuery(NSString* text) {
  NSString* value = text.lowercaseString;
  NSArray* aliases = @[@[@"commandorcontrol",@"cmd"],@[@"cmdorctrl",@"cmd"],@[@"command",@"cmd"],@[@"control",@"ctrl"],@[@"option",@"alt"],@[@"⌘",@"cmd+"],@[@"⌃",@"ctrl+"],@[@"⌥",@"alt+"],@[@"⇧",@"shift+"],@[@"↩",@"enter"],@[@"return",@"enter"],@[@"escape",@"esc"]];
  for (NSArray* pair in aliases) value = [value stringByReplacingOccurrencesOfString:pair[0] withString:pair[1]];
  NSMutableArray* tokens = [NSMutableArray array];
  for (NSString* token in [value componentsSeparatedByString:@"+"]) {
    NSString* trimmed = [token stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (trimmed.length) [tokens addObject:trimmed];
  }
  return [[tokens sortedArrayUsingSelector:@selector(compare:)] componentsJoinedByString:@"+"];
}
static BOOL RadiusSettingsShortcutMatches(NSDictionary* command, NSString* query) {
  if (!query.length) return YES;
  NSString* text = [NSString stringWithFormat:@"%@ %@ %@",NativeString(command[@"label"],@""),NativeString(command[@"description"],@""),NativeString(command[@"id"],@"")];
  if ([text localizedStandardContainsString:query]) return YES;
  NSString* normalizedQuery = RadiusSettingsNormalizedKeyQuery(query);
  NSMutableArray* accelerators = [NSMutableArray arrayWithArray:NativeArray(command[@"normalizedAlternateAccelerators"]) ?: @[]];
  for (NSString* key in @[@"accelerator",@"normalizedAccelerator",@"display"]) {
    NSString* accelerator = NativeString(command[key],@""); if (accelerator.length) [accelerators addObject:accelerator];
  }
  for (NSString* accelerator in accelerators) {
    NSString* normalized = RadiusSettingsNormalizedKeyQuery(accelerator);
    if ([normalized isEqual:normalizedQuery]) return YES;
    if (![normalizedQuery containsString:@"+"] && [normalized localizedStandardContainsString:normalizedQuery]) return YES;
  }
  return NO;
}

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
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat contentWidth = width - 2 * RadiusSettingsPageInset;
  [self resolvedSelectedShortcutCommandIdForPane:pane];

  RadiusSettingsSearchField* search = [[RadiusSettingsSearchField alloc] initWithFrame:NSMakeRect(20, 64, contentWidth, 28)];
  search.plainFilter = YES;
  search.placeholderString = @"Filter Shortcuts…"; search.accessibilityLabel = @"Filter Shortcuts";
  search.identifier = @"radius.settings.shortcut-reference.search";
  search.delegate = self; search.stringValue = self.shortcutSearchQuery ?: @"";
  self.shortcutSearchField = search;
  [self.pageChrome addSubview:search];
  RadiusSettingsActionButton* more = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:@selector(showShortcutOverflowMenu:)];
  more.plain = YES; more.image = [NSImage imageWithSystemSymbolName:@"ellipsis" accessibilityDescription:nil];
  more.accessibilityLabel = @"Shortcut options";
  more.frame = NSMakeRect(width-48,7,38,38); [self.pageChrome addSubview:more];
  [self rebuildShortcutResultsForPane:pane];
}

- (void)rebuildShortcutResultsForPane:(NSDictionary*)pane {
  [self.shortcutListView removeFromSuperview];
  NSDictionary* data = [self shortcutsDataForPane:pane];
  NSArray<NSDictionary*>* commands = [self visibleShortcutCommandsForPane:pane];
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat contentWidth = width-2*RadiusSettingsPageInset;
  ShortcutListView* list = [[ShortcutListView alloc] initWithFrame:NSMakeRect(20, 0, contentWidth, 0)];
  list.navigationDelegate = self; self.shortcutListView = list;
  [self.paneContainer addSubview:list];
  NSMutableDictionary* labels = [NSMutableDictionary dictionary];
  for (NSDictionary* category in NativeArray(data[@"categories"]) ?: @[]) labels[category[@"id"]] = category[@"label"] ?: category[@"id"];
  NSString* guidance = self.shortcutReference
                         ? @"Your current bindings, including custom actions. Search by action or key, such as cmd+k. Press Esc to return to your page."
                         : @"Search by action or key, such as cmd+k. Click a shortcut to record it; right-click for reset and conflict options.";
  NSTextField* note = RadiusSettingsNote(guidance, NSMakeRect(10, 4, contentWidth - 20, 32));
  note.font = [NSFont systemFontOfSize:11]; [list addSubview:note];
  CGFloat y = 60;
  NSUInteger index = 0;
  while (index < commands.count) {
    NSString* category = NativeString(commands[index][@"category"], @"");
    NSMutableArray* groupCommands = [NSMutableArray array];
    while (index < commands.count && [NativeString(commands[index][@"category"], @"") isEqual:category]) [groupCommands addObject:commands[index++]];
    NSTextField* heading = [self makePrimaryLabel:labels[category] ?: category.capitalizedString];
    heading.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
    heading.frame = NSMakeRect(10, y, contentWidth - 20, 16); [list addSubview:heading]; y += 26;
    CGFloat groupHeight = 0;
    for (NSDictionary* command in groupCommands) groupHeight += 39 + 24 * NativeArray(command[@"alternateDisplays"]).count;
    RadiusSettingsGroupView* group = RadiusSettingsGroup(NSMakeRect(0, y, contentWidth, groupHeight), YES);
    [list addSubview:group];
    CGFloat rowY = 0;
    for (NSDictionary* command in groupCommands) {
      NSString* commandId = NativeString(command[@"id"], @"");
      NSArray* alternateDisplays = NativeArray(command[@"alternateDisplays"]) ?: @[];
      CGFloat rowHeight = 39 + 24 * alternateDisplays.count;
      BOOL selected = [commandId isEqual:self.selectedShortcutCommandId];
      if (rowY) [group addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(10,rowY,contentWidth-20,0.5)]];
      RadiusSettingsActionButton* row = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:@selector(selectShortcutCommandFromButton:)];
      row.plain = YES;
      row.frame = NSMakeRect(0, rowY, contentWidth, rowHeight);
      row.state = selected && self.window.firstResponder == self.shortcutListView ? NSControlStateValueOn : NSControlStateValueOff;
      row.accessibilityLabel = NativeString(command[@"label"], @""); row.accessibilityHelp = NativeString(command[@"description"], @"");
      objc_setAssociatedObject(row,kActionPayloadKey,commandId,OBJC_ASSOCIATION_COPY_NONATOMIC); [group addSubview:row];
      NSTextField* label = ShortcutListLabel(NativeString(command[@"label"], @""));
      label.font = [NSFont systemFontOfSize:13]; label.frame = NSMakeRect(10,rowY+11,contentWidth-190,16); [group addSubview:label];
      ShortcutRecorderControl* recorder = [[ShortcutRecorderControl alloc] initWithFrame:NSMakeRect(contentWidth-170,rowY+7,160,24)];
      recorder.commandId = commandId; recorder.title = NativeString(command[@"display"], @"");
      recorder.accessibilityLabel = [NSString stringWithFormat:@"%@ shortcut",label.stringValue];
      recorder.accessibilityValue = recorder.title; recorder.filledKeycap = YES;
      recorder.optionsTarget = self; recorder.optionsAction = @selector(showShortcutConflictPolicyMenu:);
      recorder.accessibilityHelp = @"Click to record. Right-click for shortcut options.";
      objc_setAssociatedObject(recorder,kActionPayloadKey,commandId,OBJC_ASSOCIATION_COPY_NONATOMIC);
      recorder.enabled = !command[@"remappable"] || [command[@"remappable"] boolValue];
      recorder.canResetShortcut = recorder.enabled && ![command[@"accelerator"] ?: NSNull.null isEqual:command[@"defaultAccelerator"] ?: NSNull.null];
      recorder.bordered = NO; recorder.focusRingType = NSFocusRingTypeNone;
      [group addSubview:recorder];
      NSUInteger alternateIndex = 0;
      for (NSString* display in alternateDisplays) {
        NSTextField* alternate = ShortcutListLabel(display);
        alternate.font = [NSFont systemFontOfSize:12];
        alternate.alignment = NSTextAlignmentRight;
        alternate.textColor = NSColor.secondaryLabelColor;
        alternate.frame = NSMakeRect(contentWidth - 170, rowY + 39 + 24 * alternateIndex++, 160, 18);
        alternate.toolTip = display;
        alternate.accessibilityLabel = [NSString stringWithFormat:@"%@ alternate shortcut: %@", label.stringValue, display];
        [group addSubview:alternate];
      }
      BOOL conflicts = NativeArray(command[@"conflicts"]).count > 0;
      RadiusSettingsActionButton* options = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:@selector(showShortcutConflictPolicyMenu:)];
      options.plain = YES; options.image = [NSImage imageWithSystemSymbolName:conflicts ? @"exclamationmark.triangle" : @"ellipsis" accessibilityDescription:nil];
      options.contentTintColor = conflicts ? NSColor.systemOrangeColor : NSColor.secondaryLabelColor;
      options.accessibilityLabel = [NSString stringWithFormat:@"Options for %@",label.stringValue];
      options.toolTip = conflicts ? @"Shortcut conflict — choose conflict behavior" : @"Shortcut options";
      options.frame = NSMakeRect(contentWidth-202,rowY+7,24,24); options.enabled = recorder.enabled; options.hidden = !conflicts;
      objc_setAssociatedObject(options,kActionPayloadKey,commandId,OBJC_ASSOCIATION_COPY_NONATOMIC); [group addSubview:options];
      if (selected) { row.accessibilityValue = @"Selected"; list.selectedRow = row; }
      rowY += rowHeight;
    }
    y += group.frame.size.height + RadiusSettingsSectionGap;
  }
  if (!commands.count) {
    NSTextField* empty = RadiusSettingsNote(@"No matching shortcuts", NSMakeRect(10,60,contentWidth-20,30)); [list addSubview:empty]; y = 110;
  }
  list.frame = NSMakeRect(20,0,contentWidth,y);
  [self.paneContainer setFrameSize:NSMakeSize(width,MAX(self.settingsViewportSize.height,y))];
}
