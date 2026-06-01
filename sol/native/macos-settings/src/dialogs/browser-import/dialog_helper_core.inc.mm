static NSInteger const kBrowserImportNextResponse = 1001;
static NSInteger const kBrowserImportBackResponse = 1002;
static NSInteger const kBrowserImportArcSpacesResponse = 1003;
static NSInteger const kBrowserImportSafariArchiveResponse = 1004;
static const void* kBrowserImportBrowserIdKey = &kBrowserImportBrowserIdKey;
static NSString* const kBrowserImportManualPasswordsChoiceId = @"__manual_passwords__";

@interface BrowserImportDialogHelper : NSObject <NSWindowDelegate>
@property(nonatomic, assign) NSModalResponse modalResponse;
@property(nonatomic, assign) BOOL importPasswords;
@property(nonatomic, strong) NSMutableArray<NSString*>* selectedBrowserIds;
@property(nonatomic, strong) NSMutableSet<NSString*>* selectedBrowserIdSet;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSButton*>* browserCardButtons;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSView*>* browserSelectorRings;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSView*>* browserSelectorDots;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSNumber*>* browserProfileCounts;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSArray<NSDictionary*>*>* browserProfiles;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSArray<NSDictionary*>*>* browserImportItems;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSString*>* browserIconPaths;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSMutableSet<NSString*>*>* selectedProfileIdsByBrowser;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSString*>* browserNames;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSString*>* browserProfileUnits;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSButton*>* browserProfileButtons;
@property(nonatomic, strong) NSButton* nextButton;
@property(nonatomic, strong) FlippedView* sourceContent;
@property(nonatomic, strong) FlippedView* arcSpacesContent;
@property(nonatomic, strong) FlippedView* safariContent;
@property(nonatomic, strong) FlippedView* passwordContent;
@property(nonatomic, strong) FlippedView* importContent;
@property(nonatomic, strong) ImportFlowAnimationView* importFlowView;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSButton*>* arcSpaceCheckboxes;
@property(nonatomic, strong) FlippedView* arcSpacesList;
@property(nonatomic, strong) FlippedView* arcSpacesPreviewContainer;
@property(nonatomic, strong) NSButton* arcSpacesImportButton;
@property(nonatomic, assign) BOOL arcSpacesSelectionPrepared;
@property(nonatomic, strong) SafariArchiveDropZoneView* safariDropZone;
@property(nonatomic, copy) NSString* safariArchivePath;
@property(nonatomic, strong) FlippedView* profileSelectionOverlay;
@property(nonatomic, strong) FlippedView* profileSelectionModal;
@property(nonatomic, strong) NSTextField* profileSelectionTitle;
@property(nonatomic, strong) NSTextField* profileSelectionSubtitle;
@property(nonatomic, strong) FlippedView* profileSelectionList;
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSButton*>* profileSelectionCheckboxes;
@property(nonatomic, copy) NSString* profileSelectionBrowserId;
@property(nonatomic, strong) FlippedView* overwriteConfirmationOverlay;
@property(nonatomic, assign) BOOL overwriteConfirmationAccepted;
@property(nonatomic, copy) NSString* targetAppName;
- (NSArray<NSDictionary*>*)arcProfiles;
- (void)installArcSpacesViewInView:(FlippedView*)parentView targetAppName:(NSString*)targetAppName;
- (void)showArcSpacesSelectionScreen;
- (void)installSafariImportViewInView:(FlippedView*)parentView
                            imagePath:(NSString*)imagePath
                        targetAppName:(NSString*)targetAppName;
- (void)showSafariImportScreen;
- (void)showImportProgressWithPasswords:(BOOL)includeSecrets
                          importItemIds:(NSArray<NSString*>*)importItemIds;
- (BOOL)showOverwriteConfirmationWithProfileNames:(NSArray<NSString*>*)profileNames
                                          inPanel:(NSPanel*)panel
                                    targetAppName:(NSString*)targetAppName;
@end

@implementation BrowserImportDialogHelper

- (instancetype)init {
  self = [super init];
  if (!self) return nil;
  _modalResponse = NSModalResponseCancel;
  _importPasswords = NO;
  _selectedBrowserIds = [NSMutableArray array];
  _selectedBrowserIdSet = [NSMutableSet set];
  _browserCardButtons = [NSMutableDictionary dictionary];
  _browserSelectorRings = [NSMutableDictionary dictionary];
  _browserSelectorDots = [NSMutableDictionary dictionary];
  _browserProfileCounts = [NSMutableDictionary dictionary];
  _browserProfiles = [NSMutableDictionary dictionary];
  _browserImportItems = [NSMutableDictionary dictionary];
  _browserIconPaths = [NSMutableDictionary dictionary];
  _selectedProfileIdsByBrowser = [NSMutableDictionary dictionary];
  _browserNames = [NSMutableDictionary dictionary];
  _browserProfileUnits = [NSMutableDictionary dictionary];
  _browserProfileButtons = [NSMutableDictionary dictionary];
  _arcSpaceCheckboxes = [NSMutableDictionary dictionary];
  _profileSelectionCheckboxes = [NSMutableDictionary dictionary];
  return self;
}

- (void)registerBrowserCard:(NSButton*)card
               selectorRing:(NSView*)selectorRing
                selectorDot:(NSView*)selectorDot
              profileButton:(NSButton*)profileButton
                  browserId:(NSString*)browserId
                browserName:(NSString*)browserName
                profileUnit:(NSString*)profileUnit
                   profiles:(NSArray<NSDictionary*>*)profiles
                importItems:(NSArray<NSDictionary*>*)importItems
                   iconPath:(NSString*)iconPath
               profileCount:(NSInteger)profileCount {
  if (browserId.length == 0) return;
  self.browserCardButtons[browserId] = card;
  self.browserSelectorRings[browserId] = selectorRing;
  self.browserSelectorDots[browserId] = selectorDot;
  self.browserProfileCounts[browserId] = @(MAX(0, profileCount));
  self.browserProfiles[browserId] = profiles ? profiles : @[];
  self.browserImportItems[browserId] = importItems ? importItems : @[];
  if (iconPath.length > 0) self.browserIconPaths[browserId] = iconPath;
  self.browserNames[browserId] = browserName.length > 0 ? browserName : @"Browser";
  self.browserProfileUnits[browserId] = profileUnit.length > 0 ? profileUnit : @"profile";
  if (profileButton) {
    self.browserProfileButtons[browserId] = profileButton;
  }
  NSMutableSet<NSString*>* selectedProfileIds = [NSMutableSet set];
  for (NSDictionary* profile in profiles) {
    NSString* profileId = NativeString(DictionaryValue(profile, @"id"), @"");
    if (profileId.length > 0) [selectedProfileIds addObject:profileId];
  }
  self.selectedProfileIdsByBrowser[browserId] = selectedProfileIds;
  objc_setAssociatedObject(card, kBrowserImportBrowserIdKey, browserId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (profileButton) {
    objc_setAssociatedObject(profileButton, kBrowserImportBrowserIdKey, browserId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    profileButton.target = self;
    profileButton.action = @selector(showProfileSelection:);
  }
  if ([selectorRing isKindOfClass:[NSButton class]]) {
    NSButton* selectorButton = (NSButton*)selectorRing;
    selectorButton.target = self;
    selectorButton.action = @selector(toggleBrowserSelection:);
    objc_setAssociatedObject(selectorButton, kBrowserImportBrowserIdKey, browserId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  [self updateProfileButtonForBrowserId:browserId];
  [self setBrowserId:browserId selected:NO];
}

- (void)setNextButton:(NSButton*)nextButton {
  _nextButton = nextButton;
  [self updateNextButtonState];
}

- (void)setBrowserId:(NSString*)browserId selected:(BOOL)selected {
  if (browserId.length == 0) return;

  if (selected) {
    NSArray<NSString*>* previouslySelected = [self.selectedBrowserIds copy];
    for (NSString* previousBrowserId in previouslySelected) {
      if ([previousBrowserId isEqualToString:browserId]) continue;
      [self.selectedBrowserIdSet removeObject:previousBrowserId];
      [self.selectedBrowserIds removeObject:previousBrowserId];
      [self applyBrowserId:previousBrowserId selected:NO];
    }
  }

  BOOL wasSelected = [self.selectedBrowserIdSet containsObject:browserId];
  if (selected && !wasSelected) {
    [self.selectedBrowserIdSet addObject:browserId];
    [self.selectedBrowserIds addObject:browserId];
  } else if (!selected && wasSelected) {
    [self.selectedBrowserIdSet removeObject:browserId];
    [self.selectedBrowserIds removeObject:browserId];
  }
  [self applyBrowserId:browserId selected:selected];
  [self updateNextButtonState];
}

- (void)applyBrowserId:(NSString*)browserId selected:(BOOL)selected {
  NSButton* card = self.browserCardButtons[browserId];
  NSView* selectorRing = self.browserSelectorRings[browserId];
  NSView* selectorDot = self.browserSelectorDots[browserId];
  if (card.wantsLayer) {
    card.layer.backgroundColor = (selected ? HexColor(0xF1F4F8) : HexColor(0xF5F5F6)).CGColor;
    card.layer.borderColor = (selected ? HexColor(0xC7D2E2) : [NSColor clearColor]).CGColor;
    card.layer.borderWidth = selected ? 1.0 : 0.0;
  }
  if (selectorRing.wantsLayer) {
    selectorRing.layer.borderColor = (selected ? HexColor(0x1D1D1F) : HexColor(0xB9BDC3)).CGColor;
    selectorRing.layer.backgroundColor = NSColor.whiteColor.CGColor;
  }
  selectorDot.hidden = !selected;
  if ([card isKindOfClass:[BrowserImportCardButton class]]) {
    ((BrowserImportCardButton*)card).profileHoverEnabled = selected;
  }
  NSButton* profileButton = self.browserProfileButtons[browserId];
  if ([profileButton isKindOfClass:[HoverPillButton class]]) {
    HoverPillButton* hoverButton = (HoverPillButton*)profileButton;
    hoverButton.hoverEnabled = selected;
  }
}

- (void)updateNextButtonState {
  if (!self.nextButton) return;
  BOOL hasSelection = NO;
  if (self.selectedBrowserIds.count > 0) {
    NSString* browserId = self.selectedBrowserIds.firstObject;
    if ([browserId isEqualToString:kBrowserImportManualPasswordsChoiceId]) {
      hasSelection = YES;
    } else {
      hasSelection = [browserId isEqualToString:@"arc"]
                       ? [self.browserProfiles[browserId] count] > 0
                       : [self.selectedProfileIdsByBrowser[browserId] count] > 0;
    }
  }
  self.nextButton.enabled = hasSelection;
  self.nextButton.alphaValue = hasSelection ? 1.0 : 0.42;
}

- (NSString*)profileButtonTitleForBrowserId:(NSString*)browserId {
  NSArray* profiles = self.browserProfiles[browserId] ? self.browserProfiles[browserId] : @[];
  NSUInteger totalCount = profiles.count;
  NSUInteger selectedCount = [self.selectedProfileIdsByBrowser[browserId] count];
  NSString* unit = self.browserProfileUnits[browserId] ?: @"profile";
  NSString* pluralUnit = totalCount == 1 ? unit : [NSString stringWithFormat:@"%@s", unit];
  NSString* countText = selectedCount == totalCount
                          ? [NSString stringWithFormat:@"%lu %@", (unsigned long)totalCount, pluralUnit]
                          : [NSString stringWithFormat:@"%lu/%lu %@", (unsigned long)selectedCount, (unsigned long)totalCount, pluralUnit];
  return countText;
}

- (void)updateProfileButtonForBrowserId:(NSString*)browserId {
  NSButton* button = self.browserProfileButtons[browserId];
  if (!button) return;
  button.title = [self profileButtonTitleForBrowserId:browserId];
  NSFont* font = button.font ?: [NSFont systemFontOfSize:12.5 weight:NSFontWeightMedium];
  NSDictionary* attributes = @{NSFontAttributeName : font};
  CGFloat textWidth = ceil([button.title sizeWithAttributes:attributes].width);
  NSRect frame = button.frame;
  frame.origin.x = 82.0;
  frame.size.width = MIN(MAX(textWidth + 30.0, 52.0), 112.0);
  frame.size.height = 22.0;
  button.frame = frame;
  NSButton* card = self.browserCardButtons[browserId];
  if ([card isKindOfClass:[BrowserImportCardButton class]]) {
    NSView* hoverBackground = ((BrowserImportCardButton*)card).profileHoverBackground;
    if (hoverBackground) {
      hoverBackground.frame = NSMakeRect(frame.origin.x - 4.0, frame.origin.y, frame.size.width - 6.0, frame.size.height);
    }
  }
}

- (void)toggleBrowserSelection:(id)sender {
  NSString* browserId = objc_getAssociatedObject(sender, kBrowserImportBrowserIdKey);
  if (browserId.length == 0) return;
  if ([self.selectedBrowserIdSet containsObject:browserId]) return;
  [self setBrowserId:browserId selected:YES];
}

- (NSArray<NSString*>*)selectedProfileIdsForSelectedBrowsers {
  NSMutableArray<NSString*>* selectedProfileIds = [NSMutableArray array];
  for (NSString* browserId in self.selectedBrowserIds) {
    NSArray* profiles = self.browserProfiles[browserId] ? self.browserProfiles[browserId] : @[];
    NSSet<NSString*>* selectedForBrowser = self.selectedProfileIdsByBrowser[browserId] ? self.selectedProfileIdsByBrowser[browserId] : [NSSet set];
    for (NSDictionary* profile in profiles) {
      NSString* profileId = NativeString(DictionaryValue(profile, @"id"), @"");
      if (profileId.length > 0 && [selectedForBrowser containsObject:profileId]) {
        [selectedProfileIds addObject:profileId];
      }
    }
  }
  return selectedProfileIds;
}
