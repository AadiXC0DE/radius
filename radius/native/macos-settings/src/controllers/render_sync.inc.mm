#pragma mark - Rendering: Sync

- (void)openSyncDetail:(NSButton*)sender {
  [self visitSettingsRoute:@{@"paneId":@"sync", @"syncDetail":sender.identifier ?: @""}];
}

- (RadiusSettingsActionButton*)syncButton:(NSString*)title payload:(NSDictionary*)payload frame:(NSRect)frame {
  RadiusSettingsActionButton* button = [RadiusSettingsActionButton buttonWithTitle:title target:self action:@selector(performNativeRowAction:)];
  button.frame = frame; button.accessibilityLabel = title;
  objc_setAssociatedObject(button,kActionPayloadKey,payload,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [self.paneContainer addSubview:button];
  return button;
}

- (CGFloat)renderSyncRows:(NSArray*)rows atY:(CGFloat)y {
  if (!rows.count) return y;
  FlippedView* parent = self.paneContainer;
  FlippedView* content = [[FlippedView alloc] initWithFrame:NSMakeRect(0,y-RadiusSettingsPageInset,parent.bounds.size.width,0)];
  self.paneContainer = content;
  [self renderRowsPane:@{@"id":@"sync", @"rows":rows}];
  self.paneContainer = parent; [parent addSubview:content];
  CGFloat bottom = y;
  for (NSView* view in content.subviews) bottom = MAX(bottom,NSMaxY(view.frame)+content.frame.origin.y);
  return bottom + RadiusSettingsStackGap;
}

- (void)showSyncDeviceMenu:(NSButton*)sender {
  NSDictionary* payload = objc_getAssociatedObject(sender,kActionPayloadKey);
  if (!payload) return;
  NSMenu* menu = [[NSMenu alloc] initWithTitle:@"Device"];
  NSMenuItem* remove = [[NSMenuItem alloc] initWithTitle:@"Remove from Sync…" action:@selector(performNativeRowAction:) keyEquivalent:@""];
  remove.target = self;
  objc_setAssociatedObject(remove,kActionPayloadKey,payload,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [menu addItem:remove]; RadiusSettingsPresentMenu(menu,sender);
}

- (CGFloat)renderSyncDevices:(NSArray*)devices atY:(CGFloat)y {
  CGFloat width = self.paneContainer.bounds.size.width;
  NSTextField* heading = [NSTextField labelWithString:@"Devices"];
  heading.font = [NSFont systemFontOfSize:13]; heading.frame = NSMakeRect(30,y,width-60,16);
  [self.paneContainer addSubview:heading]; y += 26;
  if (!devices.count) return [self renderSyncRows:@[@{@"id":@"device-empty",@"label":@"Devices appear after a successful sync."}] atY:y];
  RadiusSettingsGroupView* group = RadiusSettingsGroup(NSMakeRect(20,y,width-40,54*devices.count),YES);
  [self.paneContainer addSubview:group]; CGFloat rowY = 0;
  for (NSDictionary* device in devices) {
    RadiusSettingsRowView* row = [[RadiusSettingsRowView alloc] initWithFrame:NSMakeRect(0,rowY,width-40,54)];
    [group addSubview:row];
    [row addSubview:[[RadiusSettingsIconView alloc] initWithFrame:NSMakeRect(10,15,24,24) paneId:@"sync" symbol:@"desktopcomputer"]];
    NSTextField* name = [NSTextField labelWithString:device[@"label"]]; name.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    name.lineBreakMode = NSLineBreakByTruncatingTail; name.frame = NSMakeRect(44,9,width-142,18); [row addSubview:name];
    [row addSubview:RadiusSettingsNote(device[@"value"],NSMakeRect(44,28,width-142,17))];
    RadiusSettingsActionButton* more = [RadiusSettingsActionButton buttonWithTitle:@"•••" target:self action:@selector(showSyncDeviceMenu:)];
    more.plain = YES; more.frame = NSMakeRect(width-78,13,28,28); more.accessibilityLabel = [NSString stringWithFormat:@"Options for %@",device[@"label"]];
    objc_setAssociatedObject(more,kActionPayloadKey,device[@"actionPayload"],OBJC_ASSOCIATION_RETAIN_NONATOMIC); [row addSubview:more];
    rowY += 54;
    if (rowY < group.frame.size.height) [group addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(10,rowY,width-60,0.5)]];
  }
  return y+group.frame.size.height+10;
}

- (void)renderSyncPane:(NSDictionary*)pane {
  NSDictionary* state = NativeDictionary(pane[@"sync"]) ?: @{};
  BOOL signedIn = [state[@"signedIn"] boolValue], configured = [state[@"configured"] boolValue];
  BOOL enabled = [state[@"enabled"] boolValue], busy = [state[@"busy"] boolValue];
  CGFloat width = self.paneContainer.bounds.size.width;
  NSArray* rows = NativeArray(pane[@"rows"]) ?: @[];
  NSMutableDictionary* byId = [NSMutableDictionary dictionary];
  for (NSDictionary* row in rows) if (row[@"id"]) byId[row[@"id"]] = row;
  if (!signedIn || !configured) {
    self.syncDetail = @"";
    CGFloat top = MAX(24,floor((self.settingsViewportSize.height-292)/2));
    RadiusSettingsIconView* icon = [[RadiusSettingsIconView alloc] initWithFrame:NSMakeRect(floor((width-56)/2),top,56,56) paneId:@"sync" symbol:@"arrow.triangle.2.circlepath"];
    [self.paneContainer addSubview:icon];
    NSTextField* heading = [NSTextField labelWithString:@"Sync"];
    heading.font = [NSFont systemFontOfSize:18 weight:NSFontWeightSemibold]; heading.alignment = NSTextAlignmentCenter;
    heading.frame = NSMakeRect(20,top+70,width-40,24); [self.paneContainer addSubview:heading];
    NSTextField* caption = RadiusSettingsNote(@"Sync selected profiles, bookmarks and tabs across devices\nwith end-to-end encryption.",NSMakeRect(40,top+98,width-80,38));
    caption.alignment = NSTextAlignmentCenter; [self.paneContainer addSubview:caption];
    NSArray* badges = @[@[@"Profiles",@"person.crop.rectangle",@"profiles",@100],@[@"Bookmarks",@"bookmark",@"account",@112],@[@"Tabs",@"rectangle.on.rectangle",@"tabs",@74]];
    CGFloat badgeX = floor((width-298)/2);
    for (NSArray* badge in badges) {
      CGFloat badgeWidth = [badge[3] doubleValue];
      RadiusSettingsGroupView* chip = RadiusSettingsGroup(NSMakeRect(badgeX,top+146,badgeWidth,26),YES);
      [chip addSubview:[[RadiusSettingsIconView alloc] initWithFrame:NSMakeRect(8,5,16,16) paneId:badge[2] symbol:badge[1]]];
      NSTextField* label = [NSTextField labelWithString:badge[0]]; label.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
      label.frame = NSMakeRect(30,5,badgeWidth-34,17); [chip addSubview:label]; [self.paneContainer addSubview:chip]; badgeX += badgeWidth+6;
    }
    NSDictionary* payload = signedIn ? byId[@"sync-create"][@"actionPayload"] : @{@"type":@"connect-workos-auth",@"screenHint":@"sign-in"};
    RadiusSettingsActionButton* start = [self syncButton:signedIn ? @"Turn On Sync" : @"Sign In to Sync" payload:payload frame:NSMakeRect(floor((width-142)/2),top+192,142,36)];
    start.prominent = YES; start.enabled = !busy && payload != nil;
    NSTextField* note = RadiusSettingsNote(@"Use the same Radius account on each device.",NSMakeRect(30,top+240,width-60,18));
    note.font = [NSFont systemFontOfSize:11]; note.alignment = NSTextAlignmentCenter; [self.paneContainer addSubview:note];
    if (signedIn) {
      RadiusSettingsActionButton* join = [self syncButton:@"Already syncing on another device?" payload:byId[@"sync-join"][@"actionPayload"] frame:NSMakeRect(floor((width-260)/2),top+262,260,28)];
      join.plain = YES; join.enabled = !busy;
    }
    CGFloat bottom = top+302;
    if (byId[@"sync-status"][@"actionPayload"]) bottom = [self renderSyncRows:@[byId[@"sync-status"]] atY:bottom];
    [self.paneContainer setFrameSize:NSMakeSize(width,MAX(self.settingsViewportSize.height,bottom+20))];
    return;
  }

  NSDictionary* titles = @{@"categories":@"What Syncs", @"profiles":@"Synced Profiles", @"tabs":@"Tabs from Other Devices"};
  if (!titles[self.syncDetail ?: @""]) self.syncDetail = @"";
  NSString* detail = self.syncDetail ?: @"";
  NSString* subtitle = detail.length ? [detail isEqual:@"categories"] ? @"Choose what to sync for your connected profiles." : [detail isEqual:@"profiles"] ? @"Connect profiles on this device or bring one from another device." : @"Open a tab here without changing it on the other device."
    : busy ? @"Syncing now…" : [state[@"revoked"] boolValue] ? @"This device was removed. Reconnect with your recovery file." : enabled ? @"Your selected data is encrypted across your devices." : @"Sync is off on this device. Your local data is kept.";
  CGFloat y = RadiusSettingsIntro(self.paneContainer,titles[detail] ?: @"Sync",subtitle,@"sync",@"arrow.triangle.2.circlepath");
  NSMutableArray* visible = [NSMutableArray array];
  if ([detail isEqual:@"categories"]) {
    for (NSDictionary* row in rows) if ([row[@"id"] hasPrefix:@"sync-category-"]) [visible addObject:row];
    y = [self renderSyncRows:visible atY:y];
    NSTextField* note = RadiusSettingsNote(@"Profile preferences include the profile name, color and search provider. Spaces, chats, history, passwords and website sign-ins stay on this device.",NSMakeRect(30,y+4,width-60,54));
    [self.paneContainer addSubview:note]; y += 68;
  } else if ([detail isEqual:@"profiles"]) {
    for (NSDictionary* row in rows) if ([row[@"id"] hasPrefix:@"sync-profile-"] || ([row[@"id"] hasPrefix:@"sync-remote-"] && ![row[@"id"] isEqual:@"sync-remote-tabs"])) [visible addObject:row];
    if (!visible.count) [visible addObject:@{@"id":@"empty",@"label":@"No profiles available"}];
    y = [self renderSyncRows:visible atY:y];
  } else if ([detail isEqual:@"tabs"]) {
    for (NSDictionary* row in rows) if ([row[@"id"] hasPrefix:@"sync-tab-"] || [row[@"id"] isEqual:@"sync-no-tabs"]) [visible addObject:row];
    if (!visible.count) [visible addObject:@{@"id":@"empty",@"label":@"Turn on Tabs in What Syncs to see tabs here."}];
    y = [self renderSyncRows:visible atY:y];
  } else {
    if (byId[@"sync-status"][@"actionPayload"]) [visible addObject:byId[@"sync-status"]];
    if (byId[@"sync-now"]) [visible addObject:byId[@"sync-now"]];
    y = [self renderSyncRows:visible atY:y];
    RadiusSettingsGroupView* links = RadiusSettingsGroup(NSMakeRect(20,y,width-40,132),YES); [self.paneContainer addSubview:links];
    NSInteger index = 0;
    for (NSString* destination in @[@"categories",@"profiles",@"tabs"]) {
      RadiusSettingsDisclosureButton* link = [RadiusSettingsDisclosureButton buttonWithTitle:titles[destination] target:self action:@selector(openSyncDetail:)];
      link.identifier = destination; link.accessibilityLabel = link.title; link.frame = NSMakeRect(0,index*44,width-40,44);
      [links addSubview:link];
      if (index++) [links addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(10,(index-1)*44,width-60,0.5)]];
    }
    y += 142;
    NSMutableArray* devices = [NSMutableArray array];
    for (NSDictionary* row in rows) if ([row[@"id"] hasPrefix:@"sync-device-"]) [devices addObject:row];
    y = [self renderSyncDevices:devices atY:y];
    if (byId[@"sync-export"][@"actionPayload"]) y = [self renderSyncRows:@[@{@"id":@"add-device",@"label":@"Add a device",@"description":@"Sign in to Radius on another device and open your recovery file.",@"buttonLabel":@"Save Recovery File…",@"actionPayload":byId[@"sync-export"][@"actionPayload"]}] atY:y];
    NSMutableArray* controls = [NSMutableArray array];
    if (byId[@"sync-reconnect"]) [controls addObject:byId[@"sync-reconnect"]];
    if (byId[@"sync-enabled"]) [controls addObject:byId[@"sync-enabled"]];
    y = [self renderSyncRows:controls atY:y];
  }
  if (busy) {
    // Controls can be rebuilt by a background tick while a command is pending.
    NSMutableArray* queue = [NSMutableArray arrayWithArray:self.paneContainer.subviews];
    while (queue.count) {
      NSView* view = queue.lastObject; [queue removeLastObject]; [queue addObjectsFromArray:view.subviews];
      if ([view isKindOfClass:NSControl.class] && [(NSControl*)view action] && [(NSControl*)view action] != @selector(openSyncDetail:)) [(NSControl*)view setEnabled:NO];
    }
  }
  [self.paneContainer setFrameSize:NSMakeSize(width,MAX(self.settingsViewportSize.height,y+20))];
}
