#pragma mark - Rendering: Spaces

- (NSDictionary*)spaceSettingsData {
  return NativeDictionary(SnapshotPane(self.snapshot,@"spaces")[@"spaces"]) ?: @{};
}
- (NSDictionary*)selectedSpaceItem {
  for (NSDictionary* item in [self spaceSettingsData][@"items"]) if ([item[@"id"] isEqual:self.selectedSpaceId]) return item;
  return nil;
}
- (void)showSpaceDetail:(NSView*)sender {
  NSString* spaceId = objc_getAssociatedObject(sender,kActionPayloadKey);
  if (spaceId.length) [self visitSettingsRoute:@{@"paneId":@"spaces",@"spaceId":spaceId}];
}
- (void)showCreateSpacePage:(id)sender {
  NSDictionary* data = [self spaceSettingsData];
  [self visitSettingsRoute:@{@"paneId":@"spaces",@"spaceDraft":@YES,@"spaceDraftName":@"",
    @"spaceDraftProfileId":data[@"defaultProfileId"] ?: @"",@"spaceDraftColorId":@"blue"}];
  [self.window makeFirstResponder:self.spaceNameField];
}
- (void)cancelSpaceDraft:(id)sender {
  [self.window makeFirstResponder:nil];
  if (self.navigationIndex > 0) [self settingsGoBack:nil]; else [self selectPane:@"spaces" emitAction:YES];
  while (self.navigationHistory.count > self.navigationIndex+1) [self.navigationHistory removeLastObject];
  [self rebuildPaneContent];
}
- (void)createSpaceFromPage:(id)sender {
  NSString* name = [self.spaceNameField.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (!self.creatingSpace || !name.length || name.length > 80 || !self.spaceDraftProfileId.length) return;
  NSMutableDictionary* payload = [@{@"type":@"create-space",@"name":name,@"profileId":self.spaceDraftProfileId,@"color":self.spaceDraftColorId,@"look":self.spaceDraftLook ?: RadiusDefaultLook(@"#7DAFEF")} mutableCopy];
  if (self.spaceDraftIcon.length) payload[@"icon"] = self.spaceDraftIcon;
  [self cancelSpaceDraft:nil]; EmitActionPayload(payload);
}
- (void)commitInlineSpaceName:(NSTextField*)sender {
  if (self.creatingSpace) { self.spaceDraftName = sender.stringValue; return; }
  NSDictionary* item = [self selectedSpaceItem];
  NSString* name = [sender.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (!item) return;
  if (!name.length || name.length > 80) { sender.stringValue = item[@"name"]; return; }
  if ([name isEqual:sender.identifier]) return;
  sender.identifier = name;
  if (![name isEqual:item[@"name"]]) EmitActionPayload(@{@"type":@"update-space",@"spaceId":item[@"id"],@"name":name});
}
- (void)chooseSpaceProfile:(NSMenuItem*)sender {
  NSString* profileId = sender.representedObject;
  if (self.creatingSpace) {
    self.spaceDraftProfileId = profileId;
    [self rebuildPaneContent];
  } else {
    NSDictionary* selected = [self selectedSpaceItem];
    if (selected && ![selected[@"profileId"] isEqual:profileId])
      EmitActionPayload(@{@"type":@"set-space-profile",@"spaceId":selected[@"id"],@"profileId":profileId});
  }
}
- (NSMenu*)spaceProfileMenu {
  NSMenu* menu = [[NSMenu alloc] initWithTitle:@"Profile"];
  for (NSDictionary* profile in [self spaceSettingsData][@"profiles"]) {
    NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:profile[@"name"] action:@selector(chooseSpaceProfile:) keyEquivalent:@""];
    item.target = self; item.representedObject = profile[@"id"];
    item.state = [profile[@"id"] isEqual:(self.creatingSpace ? self.spaceDraftProfileId : [self selectedSpaceItem][@"profileId"])] ? NSControlStateValueOn : NSControlStateValueOff;
    [menu addItem:item];
  }
  return menu;
}
- (NSDictionary*)currentSpaceLook {
  return self.creatingSpace ? self.spaceDraftLook ?: RadiusDefaultLook(@"#7DAFEF") : NativeDictionary([self selectedSpaceItem][@"look"]) ?: RadiusDefaultLook([self selectedSpaceItem][@"colorHex"]);
}
- (void)rebindSpaceLook {
  if (!self.spaceLookPopover.isShown) return;
  NSString* identity = self.creatingSpace ? @"draft" : self.selectedSpaceId;
  if (![self.selectedPaneId isEqual:@"spaces"] || ![identity isEqual:self.spaceLookEditingId] || !self.spaceLookAnchor) {
    [self.spaceLookPopover performClose:nil]; self.spaceLookEditor = nil; return;
  }
  self.spaceLookPopover.anchor = self.spaceLookAnchor;
  self.spaceLookPopover.positioningRect = self.spaceLookAnchor.bounds;
}
- (void)showSpaceColorMenu:(NSView*)sender {
  [self.spaceIconPopover performClose:nil];
  if (self.spaceLookPopover.isShown) { [self.spaceLookPopover performClose:nil]; return; }
  self.spaceLookEditingId = self.creatingSpace ? @"draft" : self.selectedSpaceId;
  RadiusSettingsColorEditor* editor = [[RadiusSettingsColorEditor alloc] initWithFrame:NSZeroRect];
  [editor configureLook:[self currentSpaceLook]];
  self.spaceLookEditor = editor;
  RadiusSettingsPopover* popover = [[RadiusSettingsPopover alloc] init]; self.spaceLookPopover=popover;
  NSViewController* content = [[NSViewController alloc]init]; content.view=editor;popover.contentViewController=content;popover.contentSize=editor.frame.size;
  __weak PreferencesWindowController* weakSelf=self;
  editor.onLookPreview=^(NSDictionary* look) {
    NSMutableArray* colors=[NSMutableArray array];for(NSDictionary* c in look[@"colors"])[colors addObject:RadiusLookColor(c[@"hex"])];
    weakSelf.spaceLookAnchor.colors=colors;weakSelf.spaceLookAnchor.needsDisplay=YES;
    if(weakSelf.creatingSpace)weakSelf.spaceDraftLook=look;
    else if(weakSelf.spaceLookEditingId.length) EmitActionPayload(@{@"type":@"preview-space-look",@"spaceId":weakSelf.spaceLookEditingId,@"look":look});
  };
  editor.onLookCommit=^(NSDictionary* look) {
    PreferencesWindowController* owner=weakSelf;
    if(owner.creatingSpace)owner.spaceDraftLook=look;
    else if(owner.selectedSpaceId.length)EmitActionPayload(@{@"type":@"update-space",@"spaceId":owner.selectedSpaceId,@"look":look});
  };
  NSString* editingId = [self.spaceLookEditingId copy];
  if (![editingId isEqual:@"draft"]) popover.onClose=^{EmitActionPayload(@{@"type":@"preview-space-look",@"spaceId":editingId,@"look":NSNull.null});};
  editor.onSizeChange=^(NSSize size){weakSelf.spaceLookPopover.contentSize=size;};
  [popover showRelativeToRect:sender.bounds ofView:sender preferredEdge:NSMinXEdge];
}
- (void)showSpaceProfileSettings:(id)sender {
  NSString* profileId = [self selectedSpaceItem][@"profileId"];
  if (profileId.length) {
    [self visitSettingsRoute:@{@"paneId":@"profiles",@"profileId":profileId}];
    EmitActionPayload(@{@"type":@"select-section",@"section":@"profiles"});
  }
}
- (void)showLinkedSpaceSettings:(id)sender {
  NSString* linkedId = NativeString([self selectedSpaceItem][@"linkedSpaceId"], @"");
  if (linkedId.length) [self visitSettingsRoute:@{@"paneId":@"spaces",@"spaceId":linkedId}];
}
- (void)openSelectedSpace:(id)sender {
  if (self.selectedSpaceId.length) EmitActionPayload(@{@"type":@"open-space",@"spaceId":self.selectedSpaceId});
}
- (void)showSpaceIconPicker:(NSView*)sender {
  [self.spaceLookPopover performClose:nil];
  if(self.spaceIconPopover.isShown){[self.spaceIconPopover performClose:nil];return;}
  RadiusSettingsSpaceIconPicker* picker=[[RadiusSettingsSpaceIconPicker alloc]initWithFrame:NSZeroRect];
  picker.selectedIcon=self.creatingSpace?self.spaceDraftIcon:NativeString([self selectedSpaceItem][@"icon"],@"");
  picker.tabs.selectedSegment=[picker.selectedIcon hasPrefix:@"symbol:"]?1:0;[picker rebuildGrid];
  RadiusSettingsPopover* popover=[[RadiusSettingsPopover alloc]init];self.spaceIconPopover=popover;
  NSViewController* content=[[NSViewController alloc]init];content.view=picker;popover.contentViewController=content;popover.contentSize=picker.frame.size;
  __weak PreferencesWindowController* weakSelf=self;
  picker.onChoose=^(NSString* icon){PreferencesWindowController* owner=weakSelf;[owner.spaceIconPopover performClose:nil];
    if(owner.creatingSpace){owner.spaceDraftIcon=icon;[owner rebuildPaneContent];}
    else if(owner.selectedSpaceId.length)EmitActionPayload(@{@"type":@"update-space",@"spaceId":owner.selectedSpaceId,@"icon":icon});
  };
  [popover showRelativeToRect:sender.bounds ofView:sender preferredEdge:NSMinXEdge];[popover.panel makeFirstResponder:picker.search];
}
- (void)resetSpaceDownloadDirectory:(NSMenuItem*)sender {
  NSString* spaceId = sender.representedObject;
  if (spaceId.length) EmitActionPayload(@{@"type":@"set-space-download-directory",@"spaceId":spaceId,@"directory":NSNull.null});
}
- (void)chooseSpaceDownloadDirectory:(NSMenuItem*)sender {
  NSString* spaceId = sender.representedObject;
  if (!spaceId.length) return;
  NSOpenPanel* chooser = NSOpenPanel.openPanel;
  chooser.canChooseDirectories = YES; chooser.canChooseFiles = NO; chooser.canCreateDirectories = YES;
  chooser.allowsMultipleSelection = NO; chooser.prompt = @"Choose Folder";
  chooser.message = @"Save downloads for this Space on this Mac.";
  NSDictionary* selected = [self selectedSpaceItem];
  NSString* current = NativeString(selected[@"downloadDirectory"],NativeString(selected[@"defaultDownloadDirectory"],@""));
  if (current.length) chooser.directoryURL = [NSURL fileURLWithPath:current isDirectory:YES];
  [chooser beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
    if (result == NSModalResponseOK && chooser.URL.isFileURL)
      EmitActionPayload(@{@"type":@"set-space-download-directory",@"spaceId":spaceId,@"directory":chooser.URL.path});
  }];
}
- (void)showSpaceDownloadMenu:(NSView*)sender {
  NSDictionary* selected = [self selectedSpaceItem];
  if (!selected) return;
  NSMenu* menu = [[NSMenu alloc]initWithTitle:@"Save downloads to"];
  NSMenuItem* reset = [[NSMenuItem alloc]initWithTitle:@"Default location" action:@selector(resetSpaceDownloadDirectory:) keyEquivalent:@""];
  reset.target = self; reset.representedObject = selected[@"id"];
  reset.state = [selected[@"downloadDirectory"] length] ? NSControlStateValueOff : NSControlStateValueOn;
  [menu addItem:reset];
  NSString* directory = NativeString(selected[@"downloadDirectory"],@"");
  if (directory.length) {
    NSMenuItem* current = [[NSMenuItem alloc]initWithTitle:directory.lastPathComponent action:nil keyEquivalent:@""];
    current.state = NSControlStateValueOn; current.enabled = NO; [menu addItem:current];
  }
  [menu addItem:NSMenuItem.separatorItem];
  NSMenuItem* choose = [[NSMenuItem alloc]initWithTitle:@"Choose Folder…" action:@selector(chooseSpaceDownloadDirectory:) keyEquivalent:@""];
  choose.target = self; choose.representedObject = selected[@"id"]; [menu addItem:choose];
  RadiusSettingsPresentMenu(menu,sender);
}
- (void)confirmDeleteSpace:(id)sender {
  NSDictionary* selected = [self selectedSpaceItem];
  if (!selected || ![selected[@"canDelete"] boolValue]) return;
  NSString* spaceId = selected[@"id"];
  [self.spaceDeletePanel dismissCard];
  self.spaceDeletePanel = [[RadiusSettingsQuestionPanel alloc]initWithTitle:@"Delete this Space?"
    message:@"Its tabs will close and its settings will be removed. The Profile and its sign-ins will stay." placeholder:nil confirm:@"Delete"];
  self.spaceDeletePanel.completion = ^(NSString* value) { EmitActionPayload(@{@"type":@"delete-space",@"spaceId":spaceId}); };
  [self.spaceDeletePanel presentInWindow:self.window];
}
- (void)renderSpacesPane:(NSDictionary*)pane {
  NSDictionary* data = [self spaceSettingsData];
  NSDictionary* selected = [self selectedSpaceItem];
  if (!selected && !self.creatingSpace) self.selectedSpaceId = @"";
  NSArray* profiles = NativeArray(data[@"profiles"]) ?: @[];
  if (self.creatingSpace) {
    BOOL valid = NO;
    for (NSDictionary* profile in profiles) if ([profile[@"id"] isEqual:self.spaceDraftProfileId]) valid = YES;
    if (!valid) self.spaceDraftProfileId = NativeString(data[@"defaultProfileId"],@"");
  }
  CGFloat width = self.paneContainer.bounds.size.width, cardWidth = width-40;
  NSString* title = self.creatingSpace ? @"New Space" : selected ? selected[@"name"] : @"Spaces";
  CGFloat y = RadiusSettingsIntro(self.paneContainer,title,
    self.creatingSpace ? @"A place for your tabs, with its own look and sign-ins." : selected ? @"Your tabs, look and sign-ins in one place." : @"Organize your browsing into separate spaces.",@"spaces",@"square.stack.3d.up");
  if(selected || self.creatingSpace){
    // Replace the generic feature icon and caption with the Space's identity.
    for(NSView* view in self.paneContainer.subviews.copy){
      if([view isKindOfClass:RadiusSettingsIconView.class] || ([view isKindOfClass:NSTextField.class] && view.frame.origin.y==123))[view removeFromSuperview];
    }
    RadiusSettingsSpaceIconButton* hero=[RadiusSettingsSpaceIconButton buttonWithTitle:@"" target:self action:@selector(showSpaceIconPicker:)];hero.frame=NSMakeRect(floor((width-56)/2),24,56,56);
    hero.spaceIcon=self.creatingSpace?self.spaceDraftIcon:NativeString(selected[@"icon"],@"");hero.color=RadiusLookColor([self currentSpaceLook][@"colors"][0][@"hex"]);hero.accessibilityLabel=@"Choose Space icon";[self.paneContainer addSubview:hero];
    RadiusSettingsSpaceSubtitle* subtitle=[[RadiusSettingsSpaceSubtitle alloc]initWithFrame:NSMakeRect(20,123,width-40,26)];
    NSNumber* count=self.creatingSpace?@0:selected[@"tabCount"];
    subtitle.text=count?count.integerValue==0?@"No tabs yet":[NSString stringWithFormat:@"%ld %@",(long)count.integerValue,count.integerValue==1?@"tab":@"tabs"]:@"Space";
    subtitle.shortcut=self.creatingSpace?data[@"nextShortcut"]:selected[@"shortcut"];subtitle.accessibilityElement=YES;subtitle.accessibilityRole=NSAccessibilityStaticTextRole;subtitle.accessibilityLabel=[NSString stringWithFormat:@"%@ %@",subtitle.text,subtitle.shortcut?:@""];[self.paneContainer addSubview:subtitle];
  }
  if (!selected && !self.creatingSpace) {
    NSArray* items = NativeArray(data[@"items"]) ?: @[];
    RadiusSettingsSpaceList* list = [[RadiusSettingsSpaceList alloc]initWithFrame:NSMakeRect(20,y,cardWidth,RadiusSpaceRowHeight*(items.count+1)+RadiusSpaceListInset*2)];
    list.spaceIds=[items valueForKey:@"id"];list.onReorder=^(NSArray* ids){EmitActionPayload(@{@"type":@"reorder-spaces",@"spaceIds":ids});}; [self.paneContainer addSubview:list];
    CGFloat rowY = RadiusSpaceListInset;
    for (NSDictionary* item in items) {
      RadiusSettingsSpaceRow* row = [RadiusSettingsSpaceRow buttonWithTitle:item[@"name"] target:self action:@selector(showSpaceDetail:)];
      row.frame = NSMakeRect(0,rowY,cardWidth,RadiusSpaceRowHeight); row.spaceId=item[@"id"];row.spaceIcon=NativeString(item[@"icon"],@"");row.shortcut=item[@"shortcut"];row.tabCount=item[@"tabCount"]; row.accessibilityLabel = item[@"name"];
      NSMutableArray* captions=[NSMutableArray array];
      for(NSString* key in @[@"originDescription",@"signInsDescription"])if([item[key] length])[captions addObject:item[key]];
      row.importCaption=[captions componentsJoinedByString:@" · "];row.toolTip=row.importCaption;
      row.accessibilityHelp = [NSString stringWithFormat:@"Open settings for this Space. %@", row.importCaption ?: @""];
      objc_setAssociatedObject(row,kActionPayloadKey,item[@"id"],OBJC_ASSOCIATION_COPY_NONATOMIC); [list addSubview:row];
      rowY += RadiusSpaceRowHeight; [list addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(10,rowY,cardWidth-20,0.5)]];
    }
    RadiusSettingsActionButton* add = [RadiusSettingsActionButton buttonWithTitle:@"＋  Add Space" target:self action:@selector(showCreateSpacePage:)];
    add.plain = YES; add.accessibilityLabel = @"Add Space"; add.enabled = profiles.count > 0; add.frame = NSMakeRect(cardWidth-130,rowY+8,120,28); add.autoresizingMask = NSViewMinXMargin; [list addSubview:add];
    y += list.frame.size.height;
    if (NativeArray(pane[@"listRows"]).count) y = [self renderProfileRows:pane[@"listRows"] atY:y+10];
  } else {
    RadiusSettingsGroupView* identity = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,88),YES); [self.paneContainer addSubview:identity];
    NSTextField* label = [self makePrimaryLabel:@"Name"]; label.frame = NSMakeRect(10,13,180,18); [identity addSubview:label];
    RadiusSettingsInlineTextField* name = [[RadiusSettingsInlineTextField alloc] initWithFrame:NSMakeRect(cardWidth-190,9,180,26)];
    name.stringValue = self.creatingSpace ? self.spaceDraftName ?: @"" : selected[@"name"];
    name.identifier = name.stringValue; name.placeholderString = @"Space name"; name.accessibilityLabel = @"Space name";
    name.target = self; name.action = @selector(commitInlineSpaceName:); name.delegate = self;
    [identity addSubview:name]; self.spaceNameField = name;
    [identity addSubview:[[RadiusSettingsDividerView alloc]initWithFrame:NSMakeRect(10,44,cardWidth-20,0.5)]];
    NSTextField* iconLabel=[self makePrimaryLabel:@"Icon"];iconLabel.frame=NSMakeRect(10,57,180,18);[identity addSubview:iconLabel];
    RadiusSettingsSpaceIconButton* icon=[RadiusSettingsSpaceIconButton buttonWithTitle:@"" target:self action:@selector(showSpaceIconPicker:)];icon.frame=NSMakeRect(cardWidth-40,50,30,30);icon.spaceIcon=self.creatingSpace?self.spaceDraftIcon:NativeString(selected[@"icon"],@"");icon.accessibilityLabel=@"Choose Space icon";[identity addSubview:icon];y+=98;
    NSString* origin = NativeString(selected[@"originDescription"], @"");
    if (!self.creatingSpace && origin.length) {
      NSTextField* sourceNote = RadiusSettingsNote(origin, NSMakeRect(30,y,cardWidth-20,18));
      sourceNote.toolTip=origin;sourceNote.accessibilityLabel=origin;[self.paneContainer addSubview:sourceNote];y+=28;
    }
    RadiusSettingsGroupView* look = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,54),YES); [self.paneContainer addSubview:look];
    NSTextField* lookLabel = [self makePrimaryLabel:@"Look"]; lookLabel.frame = NSMakeRect(10,9,200,18); [look addSubview:lookLabel];
    [look addSubview:RadiusSettingsNote(@"Customize this space’s color and texture.",NSMakeRect(10,27,cardWidth-66,17))];
    RadiusSettingsLookSwatch* dot=[RadiusSettingsLookSwatch buttonWithTitle:@"" target:self action:@selector(showSpaceColorMenu:)];
    dot.frame=NSMakeRect(cardWidth-36,13,28,28);dot.accessibilityLabel=@"Space Look";
    NSMutableArray* colors=[NSMutableArray array];for(NSDictionary* color in [self currentSpaceLook][@"colors"])[colors addObject:RadiusLookColor(color[@"hex"])];
    dot.colors=colors;[look addSubview:dot];self.spaceLookAnchor=dot;y+=64;
    NSString* profileName = NativeString(selected[@"profileName"],@"Choose Profile");
    if (self.creatingSpace) for (NSDictionary* profile in profiles) if ([profile[@"id"] isEqual:self.spaceDraftProfileId]) profileName = profile[@"name"];
    RadiusSettingsGroupView* signins = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,54),YES); [self.paneContainer addSubview:signins];
    NSTextField* signinLabel = [self makePrimaryLabel:@"Sign-ins"]; signinLabel.frame = NSMakeRect(10,9,180,18); [signins addSubview:signinLabel];
    NSString* relationship=self.creatingSpace ? @"Shared with spaces using this profile." : NativeString(selected[@"signInsDescription"],@"Its own sign-ins");
    if (!self.creatingSpace && [NativeString(selected[@"linkedSpaceId"],@"") length]) {
      RadiusSettingsActionButton* link=[RadiusSettingsActionButton buttonWithTitle:relationship target:self action:@selector(showLinkedSpaceSettings:)];
      link.plain=YES;link.font=[NSFont systemFontOfSize:11];link.alignment=NSTextAlignmentLeft;link.frame=NSMakeRect(5,25,MIN(cardWidth-210,[relationship sizeWithAttributes:@{NSFontAttributeName:link.font}].width+10),22);link.toolTip=relationship;link.accessibilityLabel=relationship;[signins addSubview:link];
    } else [signins addSubview:RadiusSettingsNote(relationship,NSMakeRect(10,27,cardWidth-210,17))];
    RadiusSettingsPopUpButton* profile = [[RadiusSettingsPopUpButton alloc]initWithFrame:NSMakeRect(cardWidth-200,13,190,28) pullsDown:NO];
    profile.menu = [self spaceProfileMenu]; profile.action = nil; profile.font = [NSFont systemFontOfSize:13];
    NSString* selectedProfileId = self.creatingSpace ? self.spaceDraftProfileId : selected[@"profileId"];
    for (NSMenuItem* item in profile.menu.itemArray) if ([item.representedObject isEqual:selectedProfileId]) [profile selectItem:item];
    profile.accessibilityLabel = @"Share sign-ins with Profile"; profile.toolTip = profileName; [signins addSubview:profile]; y += 64;
    [self.paneContainer addSubview:RadiusSettingsNote(self.creatingSpace ? @"The profile determines cookies, history and accounts for this space." : @"Changing this profile reopens this Space’s tabs with its sign-ins.",NSMakeRect(30,y,cardWidth-20,32))]; y += 42;
    if (self.creatingSpace) {
      RadiusSettingsActionButton* cancel = [RadiusSettingsActionButton buttonWithTitle:@"Cancel" target:self action:@selector(cancelSpaceDraft:)];
      cancel.frame = NSMakeRect(width-230,y,80,28); cancel.keyEquivalent = @"\e"; [self.paneContainer addSubview:cancel];
      RadiusSettingsActionButton* create = [RadiusSettingsActionButton buttonWithTitle:@"Create Space" target:self action:@selector(createSpaceFromPage:)];
      create.prominent = YES; create.frame = NSMakeRect(width-140,y,120,28); create.keyEquivalent = @"\r";
      NSUInteger length = [name.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length;
      create.enabled = length > 0 && length <= 80 && self.spaceDraftProfileId.length > 0;
      [self.paneContainer addSubview:create]; self.spaceCreateButton = create;
    } else {
      RadiusSettingsGroupView* downloads = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,90),YES); [self.paneContainer addSubview:downloads];
      NSTextField* downloadLabel = [self makePrimaryLabel:@"Save downloads to"]; downloadLabel.frame = NSMakeRect(10,9,200,18); [downloads addSubview:downloadLabel];
      [downloads addSubview:RadiusSettingsNote(@"For this Space on this Mac.",NSMakeRect(10,27,cardWidth-205,17))];
      NSString* directory = NativeString(selected[@"downloadDirectory"],@"");
      NSString* defaultDirectory = NativeString(selected[@"defaultDownloadDirectory"],@"~/Downloads");
      RadiusSettingsActionButton* picker = [RadiusSettingsActionButton buttonWithTitle:(directory.length ? directory.lastPathComponent : @"Default location") target:self action:@selector(showSpaceDownloadMenu:)];
      picker.plain = YES; picker.menuIndicator = YES; picker.frame = NSMakeRect(cardWidth-195,13,185,28); picker.accessibilityLabel = @"Save downloads to"; picker.toolTip = directory.length ? directory : defaultDirectory; [downloads addSubview:picker];
      [downloads addSubview:[[RadiusSettingsDividerView alloc]initWithFrame:NSMakeRect(10,54,cardWidth-20,0.5)]];
      NSString* footer = [NSString stringWithFormat:@"%@ · %@",[(directory.length ? directory : defaultDirectory) stringByAbbreviatingWithTildeInPath],directory.length ? @"for this Space" : @"from General"];
      NSTextField* folderNote = RadiusSettingsNote(footer,NSMakeRect(10,65,cardWidth-20,18)); folderNote.toolTip = directory.length ? directory : defaultDirectory; [downloads addSubview:folderNote]; y += 100;
      RadiusSettingsGroupView* deletion = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,54),YES); [self.paneContainer addSubview:deletion];
      NSTextField* deletionLabel = [self makePrimaryLabel:@"Delete Space"]; deletionLabel.frame = NSMakeRect(10,9,200,18); [deletion addSubview:deletionLabel];
      NSNumber* tabCount = selected[@"tabCount"];
      NSString* deletionNote = !tabCount ? @"Its tabs will close." : tabCount.integerValue == 0 ? @"It has no tabs to close." : [NSString stringWithFormat:@"Its %ld %@ will close.",(long)tabCount.integerValue,tabCount.integerValue == 1 ? @"tab" : @"tabs"];
      BOOL canDelete = [selected[@"canDelete"] boolValue];
      if (!canDelete) deletionNote = @"Create another Space for this Profile to delete this one.";
      [deletion addSubview:RadiusSettingsNote(deletionNote,NSMakeRect(10,27,cardWidth-110,17))];
      NSButton* remove = [self makeButton:@"Delete…" action:@selector(confirmDeleteSpace:)];
      remove.frame = NSMakeRect(cardWidth-84,13,74,28); remove.contentTintColor = NSColor.systemRedColor; remove.enabled = canDelete; remove.accessibilityLabel = @"Delete Space"; [deletion addSubview:remove]; y += 26;
    }
    y += 28;
  }
  [self.paneContainer setFrameSize:NSMakeSize(width,MAX(self.settingsViewportSize.height,y+20))];
}
