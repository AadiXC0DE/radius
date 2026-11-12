#pragma mark - Rendering: Tabs

- (void)renderTabsPane:(NSDictionary*)pane {
  NSDictionary* tabs = NativeDictionary(pane[@"tabs"]) ?: @{};
  NSArray<NSDictionary*>* options = NativeArray(tabs[@"layoutOptions"]) ?: @[];
  NSArray* rows = NativeArray(pane[@"rows"]) ?: @[];
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat y = RadiusSettingsPageInset;
  if (rows.count) {
    FlippedView* page = self.paneContainer;
    RadiusSettingsPageView* settings = [[RadiusSettingsPageView alloc] initWithFrame:NSMakeRect(0,0,width,0)];
    self.paneContainer = settings; [self renderRowsPane:@{@"rows":rows}]; self.paneContainer = page;
    [page addSubview:settings];
    // Measure actual groups rather than accumulating the renderer's trailing inset.
    CGFloat lastContentBottom = 0;
    for (NSView* view in settings.subviews) lastContentBottom = MAX(lastContentBottom,NSMaxY(view.frame));
    y = lastContentBottom + RadiusSettingsSectionGap;
  }
  if (options.count) {
    NSTextField* heading = [NSTextField labelWithString:@"Tab Layout"];
    heading.font = [NSFont systemFontOfSize:13]; heading.textColor = NSColor.secondaryLabelColor;
    heading.frame = NSMakeRect(30,y,width-60,18); [self.paneContainer addSubview:heading]; y += 26;
    CGFloat groupWidth = width-2*RadiusSettingsPageInset;
    NSUInteger columns = MIN((NSUInteger)2,options.count);
    CGFloat tileWidth = (groupWidth-20-8*(columns-1))/columns;
    CGFloat tileHeight = 180;
    NSUInteger lineCount = (options.count+columns-1)/columns;
    RadiusSettingsGroupView* group = RadiusSettingsGroup(NSMakeRect(20,y,groupWidth,20+lineCount*tileHeight+(lineCount-1)*8),YES);
    [self.paneContainer addSubview:group];
    for (NSUInteger index=0;index<options.count;index++) {
      NSDictionary* option = options[index];
      RadiusSettingsPreviewChoice* tile = [RadiusSettingsPreviewChoice buttonWithTitle:NativeString(option[@"label"],@"") target:self action:@selector(performNativeRowAction:)];
      [tile setButtonType:NSButtonTypeRadio];
      tile.frame = NSMakeRect(10+(index%columns)*(tileWidth+8),10+(index/columns)*(tileHeight+8),tileWidth,tileHeight);
      tile.state = [option[@"selected"] boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
      tile.badge = NativeString(option[@"badgeLabel"],@"");
      NSString* path = NativeString(option[@"imagePath"],@"");
      if (path.length) tile.previewImage = [[NSImage alloc] initWithContentsOfFile:path];
      NSDictionary* payload = NativeDictionary(option[@"actionPayload"]);
      tile.enabled = payload != nil && ![option[@"disabled"] boolValue];
      tile.accessibilityLabel = tile.title; tile.accessibilityHelp = tile.badge;
      objc_setAssociatedObject(tile,kActionPayloadKey,payload,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [group addSubview:tile];
    }
    y += group.frame.size.height+20;
  }
  [self.paneContainer setFrameSize:NSMakeSize(width,MAX(y,self.settingsViewportSize.height))];
}
