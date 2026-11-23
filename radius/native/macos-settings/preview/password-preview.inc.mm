// Included only by preview/main.mm, after the real Settings controller. This
// subclass is the complete adaptation seam; production native files are intact.
#import "password-model.inc.mm"

// A real AppKit field editor, but no pasteboard/services/drag transport. The
// password itself is generated only, in a noneditable NSSecureTextField.
@interface RadiusPasswordPreviewFieldEditor : NSTextView
@end
@implementation RadiusPasswordPreviewFieldEditor
- (void)copy:(id)sender {}
- (void)cut:(id)sender {}
- (void)paste:(id)sender {}
- (void)pasteAsPlainText:(id)sender {}
- (void)pasteAsRichText:(id)sender {}
- (BOOL)readSelectionFromPasteboard:(NSPasteboard*)pasteboard { return NO; }
- (BOOL)readSelectionFromPasteboard:(NSPasteboard*)pasteboard type:(NSPasteboardType)type { return NO; }
- (BOOL)writeSelectionToPasteboard:(NSPasteboard*)pasteboard types:(NSArray*)types { return NO; }
- (id)validRequestorForSendType:(NSPasteboardType)sendType returnType:(NSPasteboardType)returnType { return nil; }
- (NSMenu*)menuForEvent:(NSEvent*)event { return nil; }
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender { return NSDragOperationNone; }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender { return NO; }
- (BOOL)dragSelectionWithEvent:(NSEvent*)event offset:(NSSize)offset slideBack:(BOOL)slideBack { return NO; }
@end

@interface RadiusPasswordPreviewTextField : NSTextField
@end
@implementation RadiusPasswordPreviewTextField
- (NSMenu*)menuForEvent:(NSEvent*)event { return nil; }
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender { return NSDragOperationNone; }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender { return NO; }
@end

@interface RadiusPasswordPreviewSearchField : NSSearchField
@end
@implementation RadiusPasswordPreviewSearchField
- (NSMenu*)menuForEvent:(NSEvent*)event { return nil; }
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender { return NSDragOperationNone; }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender { return NO; }
@end

@interface RadiusPasswordPreviewController : PreferencesWindowController
@property(nonatomic, strong) RadiusPasswordPreviewModel* passwordModel;
@property(nonatomic, strong) RadiusPasswordPreviewFieldEditor* passwordFieldEditor;
@property(nonatomic, strong) NSSearchField* passwordSearch;
@property(nonatomic, strong) NSTableView* passwordTable;
@property(nonatomic, strong) NSScrollView* passwordListScroll;
@property(nonatomic, strong) NSScrollView* passwordDetailScroll;
@property(nonatomic, strong) NSTextField* passwordStatus;
@property(nonatomic, strong) NSTextField* passwordResultCount;
@property(nonatomic, strong) NSArray<NSDictionary*>* passwordVisibleRecords;
@property(nonatomic) BOOL updatingPasswordSelection;
@property(nonatomic) BOOL confirmingPasswordDelete;
@property(nonatomic) BOOL completingPasswordAuth;
@property(nonatomic) NSPoint passwordListOrigin;
@property(nonatomic, copy) NSString* passwordScenario;
@property(nonatomic, copy) NSString* passwordFocusIdentifier;
- (void)resetPasswordScenario:(NSString*)scenario;
- (void)openPasswordManager:(id)sender;
- (void)passwordAction:(NSControl*)sender;
@end

@interface RadiusPasswordPreviewController (PasswordImportPreview)
- (void)renderPasswordImportBody:(NSView*)body y:(CGFloat*)y width:(CGFloat)width;
- (BOOL)handlePasswordImportAction:(NSString*)action;
@end

@implementation RadiusPasswordPreviewController
- (instancetype)init {
  if (!(self = [super init])) return nil;
  NSString* scenario = NSProcessInfo.processInfo.environment[@"RADIUS_PASSWORD_PREVIEW_SCENARIO"] ?: @"standard";
  [self resetPasswordScenario:scenario];
  // Only the standalone preview gains wide-layout resizing.
  self.window.styleMask |= NSWindowStyleMaskResizable;
  self.window.maxSize = NSMakeSize(1500, 1100);
  if ([NSProcessInfo.processInfo.environment[@"RADIUS_PASSWORD_PREVIEW_LAYOUT"] isEqual:@"wide"])
    [self.window setContentSize:NSMakeSize(1120,720)];
  self.passwordFieldEditor = [[RadiusPasswordPreviewFieldEditor alloc] init];
  self.passwordFieldEditor.fieldEditor = YES;
  self.passwordFieldEditor.richText = NO;
  self.passwordFieldEditor.automaticTextReplacementEnabled = NO;
  self.passwordFieldEditor.automaticSpellingCorrectionEnabled = NO;
  self.passwordFieldEditor.continuousSpellCheckingEnabled = NO;
  [self.passwordFieldEditor unregisterDraggedTypes];
  return self;
}
- (BOOL)isPasswordPane { return [self.selectedPaneId hasPrefix:@"password"];
}
- (void)setSelectedPaneId:(NSString*)paneID {
  // Non-emitting selection/snapshot paths do not use applySettingsRoute:.
  if ([self.selectedPaneId hasPrefix:@"password"] && ![paneID hasPrefix:@"password"]) {
    [self.window makeFirstResponder:nil]; self.passwordFieldEditor.string = @"";
    [self.passwordModel lock]; self.confirmingPasswordDelete = NO;
  }
  [super setSelectedPaneId:paneID];
}
- (BOOL)isPasswordWide { return self.settingsViewportSize.width >= 780; }
- (void)resetPasswordScenario:(NSString*)scenario {
  [self.window makeFirstResponder:nil];
  [self.passwordModel lock];
  self.passwordFieldEditor.string = @"";
  self.passwordScenario = scenario;
  self.passwordModel = [[RadiusPasswordPreviewModel alloc] initWithScenario:scenario];
  self.confirmingPasswordDelete = NO; self.completingPasswordAuth = NO;
  self.passwordListOrigin = NSZeroPoint;
}
- (id)windowWillReturnFieldEditor:(NSWindow*)sender toObject:(id)client {
  if ([client isKindOfClass:RadiusPasswordPreviewTextField.class] || [client isKindOfClass:RadiusPasswordPreviewSearchField.class]) return self.passwordFieldEditor;
  return nil;
}
- (void)windowDidResize:(NSNotification*)notification {
  if ([self isPasswordPane]) [self rebuildPaneContent];
}
- (void)windowWillClose:(NSNotification*)notification {
  [self.passwordModel lock]; self.passwordFieldEditor.string = @"";
  [super windowWillClose:notification];
}
- (void)applySettingsRoute:(NSDictionary*)route {
  // Departure always invalidates auth and drafts, before any queued completion.
  [self.window makeFirstResponder:nil]; self.passwordFieldEditor.string = @"";
  if ([self isPasswordPane] && ![route[@"paneId"] hasPrefix:@"password"]) [self.passwordModel lock];
  else [self.passwordModel cancelTransient];
  self.confirmingPasswordDelete = NO; self.completingPasswordAuth = NO;
  [super applySettingsRoute:route];
}
- (void)rebuildPaneContent {
  if (self.passwordListScroll && self.passwordListScroll.superview)
    self.passwordListOrigin = self.passwordListScroll.contentView.bounds.origin;
  self.passwordSearch = nil; self.passwordTable = nil; self.passwordListScroll = nil;
  self.passwordDetailScroll = nil; self.passwordStatus = nil; self.passwordResultCount = nil;
  [super rebuildPaneContent];
  if ([self isPasswordPane]) {
    self.pageChromeTitle.hidden = NO;
    self.pageChromeTitle.stringValue = [self.selectedPaneId isEqual:@"passwords"] ? @"Passwords" : @"Password Manager · Synthetic";
  }
}
- (NSTextField*)passwordLabel:(NSString*)text inView:(NSView*)view y:(CGFloat*)y width:(CGFloat)width heading:(BOOL)heading {
  NSTextField* label = [NSTextField wrappingLabelWithString:text];
  label.font = [NSFont systemFontOfSize:heading ? 17 : 13 weight:heading ? NSFontWeightSemibold : NSFontWeightRegular];
  label.textColor = NSColor.labelColor;
  CGFloat height = ceil([label.cell cellSizeForBounds:NSMakeRect(0,0,width,CGFLOAT_MAX)].height);
  label.frame = NSMakeRect(12,*y,width,MAX(18,height));
  label.selectable = NO; [view addSubview:label]; *y += label.frame.size.height + 10;
  return label;
}
- (NSButton*)passwordButton:(NSString*)title identifier:(NSString*)identifier inView:(NSView*)view x:(CGFloat)x y:(CGFloat)y {
  NSButton* button = [self makeButton:title action:@selector(passwordAction:)];
  button.identifier = identifier; button.frame = NSMakeRect(x,y,button.frame.size.width,RadiusSettingsControlHeight);
  button.accessibilityLabel = title; [view addSubview:button]; return button;
}
- (void)passwordButtons:(NSArray<NSArray<NSString*>*>*)actions inView:(NSView*)view y:(CGFloat*)y width:(CGFloat)width {
  CGFloat x = 12;
  for (NSArray* pair in actions) {
    NSButton* button = [self makeButton:pair[0] action:@selector(passwordAction:)];
    if (x > 12 && x + button.frame.size.width > width + 12) { x = 12; *y += 38; }
    button.identifier = pair[1]; button.accessibilityLabel = pair[0];
    button.frame = NSMakeRect(x,*y,MIN(width,button.frame.size.width),RadiusSettingsControlHeight);
    [view addSubview:button]; x += button.frame.size.width + 8;
  }
  *y += 40;
}
- (void)openPasswordManager:(id)sender {
  [self visitSettingsRoute:@{@"paneId":@"password-manager"}];
}
- (void)renderRowsPane:(NSDictionary*)pane {
  if (![pane[@"passwordPrototype"] boolValue]) { [super renderRowsPane:pane]; return; }
  CGFloat width = self.settingsViewportSize.width;
  CGFloat height = MAX(460,self.settingsViewportSize.height);
  self.paneContainer.frame = NSMakeRect(0,0,width,height);
  CGFloat y = 12;
  [self passwordLabel:@"SYNTHETIC PROTOTYPE — no real credentials" inView:self.paneContainer y:&y width:width-40 heading:YES];
  [self passwordLabel:@"Memory-only fixtures. No Keychain, browser, vault, clipboard, export, or agent access. Never enter real account information." inView:self.paneContainer y:&y width:width-40 heading:NO];

  NSPopUpButton* scenarios = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(12,y,200,28) pullsDown:NO];
  NSArray* labels = @[@"Standard · 20 accounts", @"Already unlocked", @"Empty library", @"One login", @"10,000 accounts", @"Recently deleted", @"Provider unavailable", @"Authentication refused"];
  NSArray* values = @[@"standard",@"unlocked",@"empty",@"one",@"10k",@"deleted",@"unavailable",@"auth-refused"];
  for (NSUInteger i = 0; i < values.count; i++) {
    [scenarios addItemWithTitle:labels[i]]; scenarios.lastItem.representedObject = values[i];
    if ([values[i] isEqual:self.passwordScenario]) [scenarios selectItem:scenarios.lastItem];
  }
  scenarios.target = self; scenarios.action = @selector(passwordScenarioChanged:);
  scenarios.accessibilityLabel = @"Synthetic fixture scenario (resets all prototype changes)";
  [self.paneContainer addSubview:scenarios];
  [self passwordButton:@"Reset fixture" identifier:@"reset" inView:self.paneContainer x:220 y:y];
  if (!self.passwordModel.locked) [self passwordButton:@"Lock" identifier:@"lock" inView:self.paneContainer x:336 y:y];
  if (!self.passwordModel.locked && !self.passwordModel.passwordImportPresentation && !self.passwordModel.authorization && !self.passwordModel.draft)
    [self passwordButton:@"Bring In Demo…" identifier:@"import-start" inView:self.paneContainer x:408 y:y];
  y += 38;
  self.passwordStatus = [self passwordLabel:self.passwordModel.notice inView:self.paneContainer y:&y width:width-40 heading:NO];
  self.passwordStatus.accessibilityIdentifier = @"password-preview-status";
  if ([self.selectedPaneId isEqual:@"passwords"]) {
    RadiusSettingsGroupView* card = RadiusSettingsGroup(NSMakeRect(20,y,width-40,280),YES);
    [self.paneContainer addSubview:card]; CGFloat cy = 16;
    [self passwordLabel:@"Your Radius password library" inView:card y:&cy width:width-64 heading:YES];
    [self passwordLabel:@"Saved logins belong to your library, not a browser Profile. Signing in stays in the current Profile; cookies are never moved. This preview is local-only and does not save or fill websites." inView:card y:&cy width:width-64 heading:NO];
    [self passwordButtons:@[@[@"Open Password Manager",@"open"]] inView:card y:&cy width:width-64];
    [self passwordLabel:@"Unlock in the manager, then choose Bring In Demo for a one-time synthetic import. Import does not connect a provider or grant agent access. Provider connections, sync, backup, and Autofill remain unsupported." inView:card y:&cy width:width-64 heading:NO];
    card.frame = NSMakeRect(20,y,width-40,cy+8); self.paneContainer.frame = NSMakeRect(0,0,width,MAX(height,y+cy+28));
    return;
  }
  if (!self.passwordModel.locked && self.passwordModel.providerAvailable && !self.passwordModel.authorization && !self.passwordModel.draft && !self.passwordModel.passwordImportPresentation) {
    self.passwordSearch = [[RadiusPasswordPreviewSearchField alloc] initWithFrame:NSMakeRect(20,y,MAX(180,width-360),28)];
    self.passwordSearch.placeholderString = @"Search synthetic logins"; self.passwordSearch.stringValue = self.passwordModel.query;
    self.passwordSearch.delegate = self; self.passwordSearch.sendsSearchStringImmediately = YES;
    self.passwordSearch.accessibilityLabel = @"Search synthetic logins (Command F)";
    [self.passwordSearch unregisterDraggedTypes]; [self.paneContainer addSubview:self.passwordSearch];
    NSPopUpButton* category = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(width-332,y,156,28) pullsDown:NO];
    NSMutableArray* categories = [@[@[@"All",@"all"],@[@"Favorites",@"favorites"],@[@"Recently Deleted",@"deleted"]] mutableCopy];
    if (self.passwordModel.unresolvedPasswordConflictIDs.count) [categories addObject:@[@"Conflicts",@"conflicts"]];
    else if ([self.passwordModel.category isEqual:@"conflicts"]) self.passwordModel.category = @"all";
    for (NSArray* option in categories) {
      [category addItemWithTitle:option[0]]; category.lastItem.representedObject = option[1];
      if ([option[1] isEqual:self.passwordModel.category]) [category selectItem:category.lastItem];
    }
    category.target = self; category.action = @selector(passwordCategoryChanged:); category.accessibilityLabel = @"Password category";
    [self.paneContainer addSubview:category];
    [self passwordButton:@"New demo login" identifier:@"new" inView:self.paneContainer x:width-164 y:y];
    y += 34;
  }
  CGFloat bodyHeight = MAX(240,height-y-20);
  BOOL showList = !self.passwordModel.locked && self.passwordModel.providerAvailable && !self.passwordModel.authorization && !self.passwordModel.draft && !self.passwordModel.passwordImportPresentation &&
    (![self.selectedPaneId isEqual:@"password-detail"] || [self isPasswordWide]);
  CGFloat listWidth = [self isPasswordWide] ? 300 : width-40;
  if (showList) {
    self.passwordResultCount = [NSTextField labelWithString:@""];
    self.passwordResultCount.frame = NSMakeRect(20,y,listWidth,20); self.passwordResultCount.font = [NSFont systemFontOfSize:12];
    [self.paneContainer addSubview:self.passwordResultCount];
    self.passwordListScroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(20,y+24,listWidth,bodyHeight-24)];
    self.passwordListScroll.hasVerticalScroller = YES; self.passwordListScroll.autohidesScrollers = YES;
    self.passwordTable = [[NSTableView alloc] initWithFrame:self.passwordListScroll.bounds];
    NSTableColumn* column = [[NSTableColumn alloc] initWithIdentifier:@"synthetic-logins"]; column.width = listWidth-8;
    [self.passwordTable addTableColumn:column]; self.passwordTable.headerView = nil;
    self.passwordTable.rowHeight = 56; self.passwordTable.intercellSpacing = NSMakeSize(0,0);
    self.passwordTable.columnAutoresizingStyle = NSTableViewLastColumnOnlyAutoresizingStyle;
    self.passwordTable.delegate = self; self.passwordTable.dataSource = self;
    self.passwordTable.target = self; self.passwordTable.doubleAction = @selector(passwordOpenSelected:);
    self.passwordTable.accessibilityLabel = @"Synthetic saved logins";
    self.passwordListScroll.documentView = self.passwordTable; [self.paneContainer addSubview:self.passwordListScroll];
    [self reloadPasswordList];
    [self.passwordListScroll.contentView scrollToPoint:self.passwordListOrigin];
  }
  if (!showList || [self isPasswordWide]) {
    CGFloat x = showList ? 332 : 20;
    self.passwordDetailScroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(x,y,width-x-20,bodyHeight)];
    self.passwordDetailScroll.hasVerticalScroller = YES; self.passwordDetailScroll.autohidesScrollers = YES;
    self.passwordDetailScroll.drawsBackground = NO; [self.paneContainer addSubview:self.passwordDetailScroll];
    [self renderPasswordDetail];
  }
  self.paneContainer.frame = NSMakeRect(0,0,width,MAX(height,y+bodyHeight+20));
}
- (void)reloadPasswordList {
  self.passwordVisibleRecords = self.passwordModel.visibleRecords;
  self.passwordResultCount.stringValue = self.passwordVisibleRecords.count ? [NSString stringWithFormat:@"%lu synthetic logins",(unsigned long)self.passwordVisibleRecords.count] : self.passwordModel.query.length ? @"No matching logins. Try another search." : @"No logins in this category.";
  self.updatingPasswordSelection = YES; [self.passwordTable reloadData];
  NSUInteger selected = [self.passwordVisibleRecords indexOfObjectPassingTest:^BOOL(NSDictionary* item, NSUInteger index, BOOL* stop) { return [item[@"id"] isEqual:self.passwordModel.selectedID]; }];
  [self.passwordTable selectRowIndexes:selected == NSNotFound ? NSIndexSet.indexSet : [NSIndexSet indexSetWithIndex:selected] byExtendingSelection:NO];
  self.updatingPasswordSelection = NO;
}
- (NSInteger)numberOfRowsInTableView:(NSTableView*)tableView {
  return tableView == self.passwordTable ? self.passwordVisibleRecords.count : [super numberOfRowsInTableView:tableView];
}
- (BOOL)tableView:(NSTableView*)tableView shouldSelectRow:(NSInteger)row {
  // The inherited chat delegate deliberately rejects non-chat tables. Native
  // pointer/keyboard/AX selection consults this gate; selectRowIndexes: does not.
  if (tableView != self.passwordTable) return [super tableView:tableView shouldSelectRow:row];
  return !self.passwordModel.locked && self.passwordModel.providerAvailable &&
    !self.passwordModel.authorization && !self.passwordModel.draft &&
    row >= 0 && row < (NSInteger)self.passwordVisibleRecords.count;
}
- (CGFloat)tableView:(NSTableView*)tableView heightOfRow:(NSInteger)row {
  return tableView == self.passwordTable ? tableView.rowHeight : [super tableView:tableView heightOfRow:row];
}
- (NSView*)tableView:(NSTableView*)tableView viewForTableColumn:(NSTableColumn*)column row:(NSInteger)row {
  if (tableView != self.passwordTable) return [super tableView:tableView viewForTableColumn:column row:row];
  NSDictionary* item = self.passwordVisibleRecords[row];
  NSTableCellView* cell = [[NSTableCellView alloc] initWithFrame:NSMakeRect(0,0,column.width,56)];
  NSTextField* title = [NSTextField labelWithString:[NSString stringWithFormat:@"%@%@",[item[@"favorite"] boolValue] ? @"★ " : @"",item[@"name"]]];
  title.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium]; title.frame = NSMakeRect(8,30,column.width-16,18);
  title.lineBreakMode = NSLineBreakByTruncatingTail; title.toolTip = item[@"name"]; cell.textField = title; [cell addSubview:title];
  NSTextField* subtitle = [NSTextField labelWithString:item[@"username"]]; subtitle.font = [NSFont systemFontOfSize:12];
  subtitle.textColor = NSColor.secondaryLabelColor; subtitle.frame = NSMakeRect(8,8,column.width-16,18);
  subtitle.lineBreakMode = NSLineBreakByTruncatingTail; [cell addSubview:subtitle];
  cell.accessibilityLabel = [NSString stringWithFormat:@"%@, %@, %@",item[@"name"],item[@"username"],item[@"source"]];
  return cell;
}
- (void)tableViewSelectionDidChange:(NSNotification*)notification {
  if (notification.object != self.passwordTable) { [super tableViewSelectionDidChange:notification]; return; }
  NSInteger row = self.passwordTable.selectedRow;
  if (self.updatingPasswordSelection || row < 0 || row >= (NSInteger)self.passwordVisibleRecords.count) return;
  [self.passwordModel selectRecord:self.passwordVisibleRecords[row][@"id"]];
  if ([self isPasswordWide]) [self renderPasswordDetail];
  else [self passwordOpenSelected:nil];
}
- (void)passwordOpenSelected:(id)sender {
  if (self.passwordModel.selectedRecord && ![self isPasswordWide]) [self visitSettingsRoute:@{@"paneId":@"password-detail"}];
}
- (void)controlTextDidChange:(NSNotification*)notification {
  if (notification.object == self.passwordSearch) {
    self.passwordModel.query = self.passwordSearch.stringValue;
    [self.passwordModel cancelTransient]; self.passwordModel.selectedID = nil;
    self.passwordListOrigin = NSZeroPoint; [self reloadPasswordList]; [self renderPasswordDetail]; return;
  }
  NSTextField* field = notification.object;
  if ([field isKindOfClass:RadiusPasswordPreviewTextField.class]) {
    if (field.stringValue.length > 200) field.stringValue = [field.stringValue substringToIndex:200];
    if (self.passwordModel.draft) self.passwordModel.draft[field.identifier] = field.stringValue;
    return;
  }
  [super controlTextDidChange:notification];
}
- (BOOL)handleSettingsNavigationKeyEvent:(NSEvent*)event {
  if ([self isPasswordPane] && event.window == self.window && event.type == NSEventTypeKeyDown) {
    NSEventModifierFlags flags = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
    if ((flags & NSEventModifierFlagCommand) && [event.charactersIgnoringModifiers.lowercaseString isEqual:@"f"]) {
      if (!self.passwordSearch && !self.passwordModel.locked && !self.passwordModel.draft && !self.passwordModel.authorization) [self visitSettingsRoute:@{@"paneId":@"password-manager"}];
      if (self.passwordSearch) [self.window makeFirstResponder:self.passwordSearch]; return YES;
    }
    if (event.keyCode == 53 && (self.passwordModel.draft || self.passwordModel.authorization || self.confirmingPasswordDelete || self.passwordModel.passwordImportPresentation)) {
      [self passwordCancel]; return YES;
    }
    if (event.keyCode == 36 && self.window.firstResponder == self.passwordTable) { [self passwordOpenSelected:nil]; return YES; }
  }
  return [super handleSettingsNavigationKeyEvent:event];
}
- (void)passwordScenarioChanged:(NSPopUpButton*)sender {
  [self resetPasswordScenario:sender.selectedItem.representedObject]; [self rebuildPaneContent];
}
- (void)passwordCategoryChanged:(NSPopUpButton*)sender {
  [self.passwordModel cancelTransient]; self.passwordModel.selectedID = nil;
  self.passwordModel.category = sender.selectedItem.representedObject; self.passwordListOrigin = NSZeroPoint;
  if ([self.selectedPaneId isEqual:@"password-detail"] && ![self isPasswordWide]) [self settingsGoBack:nil];
  else { [self reloadPasswordList]; [self renderPasswordDetail]; }
}
- (void)renderPasswordDetail {
  if (!self.passwordDetailScroll) return;
  CGFloat width = self.passwordDetailScroll.contentSize.width;
  RadiusSettingsGroupView* body = RadiusSettingsGroup(NSMakeRect(0,0,width,200),YES);
  self.passwordDetailScroll.documentView = body;
  CGFloat y = 14, inner = width-24;
  RadiusPasswordPreviewModel* model = self.passwordModel;
  if (!model.providerAvailable) {
    [self passwordLabel:@"Password provider unavailable" inView:body y:&y width:inner heading:YES];
    [self passwordLabel:@"The fixture provider is unavailable. No OS store was contacted, and no data was lost. Restore the synthetic provider, then unlock to retry." inView:body y:&y width:inner heading:NO];
    [self passwordButtons:@[@[@"Restore synthetic provider",@"provider-retry"]] inView:body y:&y width:inner];
  } else if (model.authorization) {
    [self passwordLabel:@"Simulated authentication" inView:body y:&y width:inner heading:YES];
    [self passwordLabel:[NSString stringWithFormat:@"Authorize “%@” for this fixture only. This is not Touch ID or an OS-password prompt. Cancel and Refuse leave the operation unapplied.",model.authorization[@"operation"]] inView:body y:&y width:inner heading:NO];
    if (!self.completingPasswordAuth) [self passwordButtons:@[@[@"Approve simulation",@"approve"],@[@"Cancel",@"cancel"],@[@"Refuse",@"refuse"]] inView:body y:&y width:inner];
    else [self passwordLabel:@"Completing simulation…" inView:body y:&y width:inner heading:NO];
  } else if (model.locked) {
    [self passwordLabel:@"Password library is locked" inView:body y:&y width:inner heading:YES];
    [self passwordLabel:@"No account metadata is shown while locked. Unlock uses fixture-driven approval; no system authentication or real credentials are accessed." inView:body y:&y width:inner heading:NO];
    [self passwordButtons:@[@[@"Simulate Unlock",@"unlock"]] inView:body y:&y width:inner];
  } else if (model.passwordImportPresentation) {
    [self renderPasswordImportBody:body y:&y width:inner];
  } else if (model.draft) {
    [self passwordLabel:@"Edit synthetic login" inView:body y:&y width:inner heading:YES];
    for (NSArray* fieldInfo in @[@[@"Name",@"name"],@[@"Synthetic username (@example.test)",@"username"],@[@"Website origin (https://…example.test)",@"origin"]]) {
      [self passwordLabel:fieldInfo[0] inView:body y:&y width:inner heading:NO];
      RadiusPasswordPreviewTextField* input = [[RadiusPasswordPreviewTextField alloc] initWithFrame:NSMakeRect(12,y,inner,28)];
      input.identifier = fieldInfo[1]; input.stringValue = model.draft[fieldInfo[1]]; input.delegate = self;
      input.accessibilityLabel = fieldInfo[0]; input.editable = YES; input.selectable = YES;
      [input unregisterDraggedTypes]; [body addSubview:input]; y += 38;
    }
    [self passwordLabel:@"Generated demo password · never enter a real secret" inView:body y:&y width:inner heading:NO];
    NSSecureTextField* password = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(12,y,inner,28)];
    password.stringValue = RadiusSyntheticPassword(model.draft); password.editable = NO; password.selectable = NO;
    password.accessibilityLabel = @"Generated synthetic password, masked and read-only"; password.accessibilityValue = @"Masked";
    [body addSubview:password]; y += 38;
    [self passwordButtons:@[@[@"Generate demo value",@"generate"],@[@"Save",@"save"],@[@"Cancel",@"cancel"]] inView:body y:&y width:inner];
    [self passwordButtons:@[@[@"Simulate concurrent update",@"stale"]] inView:body y:&y width:inner];
  } else if (!model.selectedRecord) {
    [self passwordLabel:@"Select a synthetic login" inView:body y:&y width:inner heading:YES];
    [self passwordLabel:@"Search by site, username, account label, or import source. Favorites and Recently Deleted keep the same account identities." inView:body y:&y width:inner heading:NO];
  } else {
    NSDictionary* item = model.selectedRecord;
    [self passwordLabel:item[@"name"] inView:body y:&y width:inner heading:YES];
    [self passwordLabel:[NSString stringWithFormat:@"Website origin\n%@\n\nUsername\n%@\n\nSource\n%@\n\nModified\n%@",item[@"origin"],item[@"username"],item[@"source"],item[@"modified"]] inView:body y:&y width:inner heading:NO];
    BOOL revealed = [model.revealedID isEqual:item[@"id"]];
    NSTextField* secret = [self passwordLabel:revealed ? RadiusSyntheticPassword(item) : @"Password: •••••••••••• (masked)" inView:body y:&y width:inner heading:NO];
    secret.accessibilityLabel = revealed ? @"Synthetic demo password revealed visually" : @"Password masked";
    secret.accessibilityValue = @"Synthetic password omitted from accessibility value";
    NSArray* variants = model.passwordConflictPresentation;
    if (variants.count) {
      [self passwordLabel:@"Same account · different saved values" inView:body y:&y width:inner heading:YES];
      [self passwordLabel:@"These logins share the full origin and username, but their values differ. Both remain masked. Source dates do not prove which works; nothing is preferred automatically." inView:body y:&y width:inner heading:NO];
      for (NSDictionary* variant in variants) [self passwordLabel:[NSString stringWithFormat:@"%@\n%@\n%@\n%@\nSource: %@\nModified: %@\nPassword: masked",variant[@"name"],variant[@"id"],variant[@"origin"],variant[@"username"],variant[@"source"],variant[@"modified"]] inView:body y:&y width:inner heading:NO];
      if ([model.unresolvedPasswordConflictIDs containsObject:model.selectedID])
        [self passwordButtons:@[@[@"Keep Both · mark reviewed",@"import-keep-both"]] inView:body y:&y width:inner];
      else [self passwordLabel:@"Reviewed: both variants retained, with no preferred password." inView:body y:&y width:inner heading:NO];
    }
    if ([item[@"deleted"] boolValue]) {
      [self passwordLabel:@"Deleted November 13, 2026 (fixture). Retained until reset; expiry and permanent deletion are not simulated." inView:body y:&y width:inner heading:NO];
      [self passwordButtons:@[@[@"Restore login",@"restore"]] inView:body y:&y width:inner];
    } else if (self.confirmingPasswordDelete) {
      [self passwordLabel:@"Move this login to Recently Deleted? You can restore it. Return does not confirm deletion." inView:body y:&y width:inner heading:NO];
      [self passwordButtons:@[@[@"Cancel",@"cancel"],@[@"Move to Deleted",@"confirm-delete"]] inView:body y:&y width:inner];
    } else {
      [self passwordButtons:@[@[@"Edit",@"edit"],@[revealed ? @"Hide demo password" : @"Simulate reveal",revealed ? @"hide" : @"reveal"],@[[item[@"favorite"] boolValue] ? @"Unfavorite" : @"Favorite",@"favorite"],@[@"Delete…",@"delete"]] inView:body y:&y width:inner];
    }
  }
  [self passwordLabel:@"Agent access is disabled. Importing a snapshot grants no actor, task, or site permission. Provider connections, real import, clipboard, export, and sync are unavailable; no production adapter is connected." inView:body y:&y width:inner heading:NO];
  if (model.providerAvailable && !model.authorization && !model.draft)
    [self passwordButtons:@[@[@"Simulate provider failure",@"provider-fail"]] inView:body y:&y width:inner];
  body.frame = NSMakeRect(0,0,width,MAX(y+4,self.passwordDetailScroll.contentSize.height));
}
- (void)passwordCancel {
  [self.window makeFirstResponder:nil]; self.passwordFieldEditor.string = @"";
  BOOL importing = self.passwordModel.passwordImportPresentation != nil;
  if (importing) [self.passwordModel dismissPasswordImport];
  [self.passwordModel cancelTransient]; self.confirmingPasswordDelete = NO; self.completingPasswordAuth = NO;
  if (!importing) self.passwordModel.notice = @"Cancelled. No changes were saved.";
  [self rebuildPaneContent]; [self restorePasswordFocus];
}
- (void)restorePasswordFocus {
  // Native focus restoration after inline authentication/editor replacement.
  NSMutableArray* pending = [NSMutableArray arrayWithObject:self.paneContainer];
  while (pending.count) {
    NSView* view = pending.lastObject; [pending removeLastObject];
    if ([view.identifier isEqual:self.passwordFocusIdentifier]) { [self.window makeFirstResponder:view]; return; }
    [pending addObjectsFromArray:view.subviews];
  }
  if (self.passwordTable) [self.window makeFirstResponder:self.passwordTable];
}
- (void)passwordAction:(NSControl*)sender {
  NSString* action = sender.identifier;
  RadiusPasswordPreviewModel* model = self.passwordModel;
  [self.window makeFirstResponder:nil]; self.passwordFieldEditor.string = @"";
  if ([self handlePasswordImportAction:action]) return;
  if ([action isEqual:@"open"]) { [self openPasswordManager:sender]; return; }
  if ([action isEqual:@"cancel"]) { [self passwordCancel]; return; }
  if ([action isEqual:@"reset"]) [self resetPasswordScenario:self.passwordScenario];
  else if ([action isEqual:@"lock"]) { [model lock]; self.confirmingPasswordDelete = NO; }
  else if ([action isEqual:@"provider-fail"]) [model setProviderUnavailable:YES];
  else if ([action isEqual:@"provider-retry"]) [model setProviderUnavailable:NO];
  else if ([@[@"unlock",@"edit",@"reveal",@"new"] containsObject:action]) {
    self.passwordFocusIdentifier = action; [model beginAuthorization:action];
  } else if ([@[@"approve",@"refuse"] containsObject:action]) {
    NSUInteger ticket = [model.authorization[@"ticket"] unsignedIntegerValue];
    self.completingPasswordAuth = YES; [self renderPasswordDetail];
    __weak RadiusPasswordPreviewController* weakSelf = self;
    // Simulated async completion on the next turn, no timer/input delay. Model
    // ticket + identity invalidates a completion after lock/reset/departure.
    dispatch_async(dispatch_get_main_queue(), ^{
      RadiusPasswordPreviewController* owner = weakSelf;
      if (!owner || owner.passwordModel != model) return;
      [model completeAuthorization:ticket outcome:action]; owner.completingPasswordAuth = NO;
      [owner rebuildPaneContent]; [owner restorePasswordFocus];
    }); return;
  } else if ([action isEqual:@"save"]) [model saveDraft];
  else if ([action isEqual:@"generate"]) [model generateSyntheticPassword];
  else if ([action isEqual:@"stale"]) { [model simulateConcurrentChange]; model.notice = @"A concurrent fixture update occurred. Save will reject the stale draft."; }
  else if ([action isEqual:@"hide"]) model.revealedID = nil;
  else if ([action isEqual:@"favorite"]) [model toggleFavorite];
  else if ([action isEqual:@"delete"]) { self.confirmingPasswordDelete = YES; self.passwordFocusIdentifier = @"delete"; }
  else if ([action isEqual:@"confirm-delete"]) { if (self.confirmingPasswordDelete) [model deleteSelected]; self.confirmingPasswordDelete = NO; }
  else if ([action isEqual:@"restore"]) [model restoreSelected];
  [self rebuildPaneContent];
}
@end
#import "password-import-preview.inc.mm"
