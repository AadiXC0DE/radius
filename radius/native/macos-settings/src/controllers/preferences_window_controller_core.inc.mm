#pragma mark - PreferencesWindowController

@interface PreferencesWindowController : NSWindowController <NSWindowDelegate, NSToolbarDelegate, NSTextFieldDelegate, NSSearchFieldDelegate, NSPopoverDelegate, NSTableViewDataSource, NSTableViewDelegate, ShortcutListNavigationDelegate>

@property(nonatomic, strong) NSDictionary* snapshot;
@property(nonatomic, strong) NSString* selectedPaneId;
@property(nonatomic, strong) NSScrollView* scrollView;
@property(nonatomic, strong) FlippedView* paneContainer;
@property(nonatomic, strong) NSMutableArray<NSToolbarItemIdentifier>* toolbarItemIdentifiers;
@property(nonatomic, weak) NSView* accountIdentityCard;
@property(nonatomic, weak) NSView* accountAppearanceCard;
@property(nonatomic, strong) NSArray<NSView*>* accountIdentitySeparators;
@property(nonatomic, weak) NSPopUpButton* appearancePopup;
@property(nonatomic, strong) NSString* selectedProfileId;
@property(nonatomic, assign) BOOL profileSelectionCleared;
@property(nonatomic, strong) NSPanel* profileSheet;
@property(nonatomic, strong) NSTextField* profileSheetInput;
@property(nonatomic, strong) NSButton* profileSheetConfirmButton;
@property(nonatomic, strong) NSString* profileSheetMode;
@property(nonatomic, strong) NSDictionary* profileSheetProfileItem;
@property(nonatomic, strong) NSNumber* profileSheetSourceWindowId;
@property(nonatomic, strong) NSPopover* profileColorPopover;
@property(nonatomic, strong) NSPanel* browserImportPanel;
@property(nonatomic, strong) BrowserImportDialogHelper* browserImportDialogHelper;
// Profile id whose colour-picker popover is currently shown. Tracked so the
// popover can be re-anchored to the freshly-rebuilt dot view after a snapshot
// refresh (e.g. after the user picks a colour and the rebuild tears down and
// recreates the row).
@property(nonatomic, copy) NSString* profileColorPopoverProfileId;
// The view the popover is anchored to. Stored explicitly because NSPopover
// does not expose its positioningView publicly. We anchor to a stable
// container (window contentView) so the popover survives row rebuilds and
// can be repositioned via positioningRect without close/reopen flicker.
@property(nonatomic, weak) NSView* profileColorPopoverAnchorView;
@property(nonatomic, strong) FlippedView* chatPaneView;
@property(nonatomic, strong) NSTextField* chatDefaultHeader;
@property(nonatomic, strong) NSPopUpButton* chatDefaultPopup;
@property(nonatomic, strong) NSTextField* chatConnectHeader;
@property(nonatomic, strong) FlippedView* chatAgentsGroup;
@property(nonatomic, strong) NSArray<NSString*>* chatAgentOrder;
@property(nonatomic, strong) NSMutableDictionary<NSString*, ChatAgentRowView*>* chatAgentRowViews;
@property(nonatomic, copy) NSString* selectedChatAgentId;
@property(nonatomic, weak) FlippedView* chatProviderListContainer;
@property(nonatomic, weak) NSTableView* chatProviderTableView;
@property(nonatomic, strong) NSArray<NSDictionary*>* chatProviderTableAgents;
@property(nonatomic, weak) FlippedView* chatProviderBottomBar;
@property(nonatomic, weak) FlippedView* chatDetailContainer;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSString*>* selectedChatSetupLaneIds;
@property(nonatomic, strong) NSPopover* chatAdvancedSetupHelpPopover;
@property(nonatomic, assign) BOOL updatingChatProviderTableSelection;
@property(nonatomic, copy) NSString* selectedShortcutCommandId;
@property(nonatomic, copy) NSString* selectedShortcutCategory;
@property(nonatomic, copy) NSString* shortcutSearchQuery;
@property(nonatomic, strong) NSTextField* shortcutSearchField;
@property(nonatomic, weak) ShortcutListView* shortcutListView;

+ (instancetype)sharedController;
- (BOOL)showWithSnapshotJson:(NSString*)snapshotJson;
- (BOOL)updateWithSnapshotJson:(NSString*)snapshotJson;
- (BOOL)updateAppearanceWithJson:(NSString*)appearanceJson;
- (BOOL)focus;
- (BOOL)closeWindowController;
- (void)refreshAccountAppearanceSurfaces;
- (void)selectAppearancePopupPreference:(NSString*)preference;
- (BOOL)showDeviceCodeDialog:(NSString*)code url:(NSString*)url;
- (NSDictionary*)showBrowserImportDialogWithData:(NSDictionary*)data;
- (BOOL)showBrowserImportProgressWithData:(NSDictionary*)data;
- (BOOL)showBrowserImportOverwriteConfirmationWithData:(NSDictionary*)data;
- (BOOL)closeBrowserImportDialog;
- (void)renderAccountPane:(NSDictionary*)pane;
- (void)renderTabsPane:(NSDictionary*)pane;
- (void)renderChatPane:(NSDictionary*)pane;
- (BOOL)applyChatPaneSnapshotIfPossible:(NSDictionary*)pane;
- (void)renderShortcutsPane:(NSDictionary*)pane;
- (void)renderProfilesPane:(NSDictionary*)pane;
- (void)renderRowsPane:(NSDictionary*)pane;
- (void)renderFallbackPane:(NSDictionary*)pane;
- (void)renderAboutPane:(NSDictionary*)pane;
- (void)renderDiaPrivacyPane:(NSDictionary*)pane;
- (void)renderResilientChatPaneWithPlaceholder:(NSString*)placeholder
                                  popupEnabled:(BOOL)popupEnabled
                           defaultAgentOptions:(NSArray<NSDictionary*>*)defaultAgentOptions
                                     agentRows:(NSArray<NSDictionary*>*)agentRows;
- (NSButton*)makePrimaryActionButton:(NSString*)title action:(SEL)action;
- (void)defaultChatAgentSelectionChanged:(NSPopUpButton*)sender;
- (void)selectActiveChatSetupLaneFromSegment:(NSSegmentedControl*)sender;
- (void)selectChatSetupLaneFromSegment:(NSSegmentedControl*)sender;
- (void)showChatAdvancedSetupHelp:(NSButton*)sender;
- (void)openChatAdvancedSetupDocs:(NSButton*)sender;
- (void)saveChatApiKeyFromButton:(NSButton*)sender;
- (void)removeChatApiKeyFromButton:(NSButton*)sender;
- (void)saveChatApiKeyFromTextField:(NSTextField*)sender;
- (void)selectShortcutCommandFromButton:(id)sender;
- (NSArray<NSDictionary*>*)visibleShortcutCommandsForPane:(NSDictionary*)pane;
- (void)focusShortcutListAfterRebuild;
- (void)selectShortcutCategoryFromPopup:(NSPopUpButton*)sender;
- (void)selectShortcutCategoryFromMenuItem:(NSMenuItem*)sender;
- (void)showShortcutCategoryMenu:(NSButton*)sender;
- (void)showShortcutOverflowMenu:(NSButton*)sender;
- (void)showShortcutConflictPolicyMenu:(NSButton*)sender;
- (void)clearSelectedShortcut:(id)sender;
- (void)resetSelectedShortcut:(id)sender;
- (void)settingsPopupSelectionChanged:(NSPopUpButton*)sender;
- (void)settingsSegmentSelectionChanged:(NSSegmentedControl*)sender;
- (NSImage*)settingsMenuIconImageForOption:(NSDictionary*)option label:(NSString*)label;
- (NSImage*)settingsMenuIconImageForAgentLogo:(NSString*)agentId label:(NSString*)label;
- (NSImage*)settingsMenuIconImageFromSourceImage:(NSImage*)sourceImage
                                           label:(NSString*)label
                                   plateColorHex:(NSString*)plateColorHex;
- (NSRect)contentRectByTrimmingTransparentPadding:(NSImage*)image;

@end

@implementation PreferencesWindowController

+ (instancetype)sharedController {
  static PreferencesWindowController* instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{ instance = [[PreferencesWindowController alloc] init]; });
  return instance;
}

- (instancetype)init {
  const CGFloat settingsContentWidth = 584.0;
  const CGFloat settingsContentHeight = 372.0;
  NSWindow* window = [[NSWindow alloc]
    initWithContentRect:NSMakeRect(0, 0, settingsContentWidth, settingsContentHeight)
              styleMask:(NSWindowStyleMaskTitled |
                          NSWindowStyleMaskClosable |
                          NSWindowStyleMaskMiniaturizable |
                          NSWindowStyleMaskUnifiedTitleAndToolbar)
                backing:NSBackingStoreBuffered
                  defer:NO];

  self = [super initWithWindow:window];
  if (!self) return nil;

  window.title = @"Settings";
  window.minSize = NSMakeSize(settingsContentWidth, settingsContentHeight);
  window.maxSize = NSMakeSize(settingsContentWidth, settingsContentHeight);
  window.releasedWhenClosed = NO;
  window.delegate = self;
  window.titleVisibility = NSWindowTitleVisible;
  if (@available(macOS 11.0, *)) {
    window.toolbarStyle = NSWindowToolbarStylePreference;
  }

  self.toolbarItemIdentifiers = [NSMutableArray array];
  self.chatAgentOrder = @[ @"codex" ];
  self.chatAgentRowViews = [NSMutableDictionary dictionary];
  self.selectedChatSetupLaneIds = [NSMutableDictionary dictionary];
  self.selectedShortcutCategory = @"all";
  self.shortcutSearchQuery = @"";

  self.scrollView = [[NSScrollView alloc] initWithFrame:window.contentView.bounds];
  self.scrollView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  self.scrollView.hasVerticalScroller = YES;
  self.scrollView.autohidesScrollers = YES;
  self.scrollView.drawsBackground = NO;
  self.scrollView.automaticallyAdjustsContentInsets = YES;

  FlippedView* docView = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, settingsContentWidth, settingsContentHeight)];
  docView.autoresizingMask = NSViewWidthSizable;
  self.scrollView.documentView = docView;
  self.paneContainer = docView;

  [window.contentView addSubview:self.scrollView];

  return self;
}
