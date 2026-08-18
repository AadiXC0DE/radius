#pragma mark - Profile Menu Helper

@interface ProfileMenuHelper : NSObject
@property(nonatomic, strong) NSString* selectedAction;
@property(nonatomic, strong) NSString* selectedProfileId;
@end

@implementation ProfileMenuHelper
- (void)selectProfile:(NSMenuItem*)sender {
  self.selectedAction = @"select-profile";
  id profileId = objc_getAssociatedObject(sender, kActionPayloadKey);
  if ([profileId isKindOfClass:[NSString class]]) {
    self.selectedProfileId = (NSString*)profileId;
  }
}
- (void)editProfiles:(id)sender {
  self.selectedAction = @"edit-profiles";
}
- (void)openPrivateWindow:(id)sender {
  self.selectedAction = @"open-private-window";
}
@end

#pragma mark - Extension Actions Menu Helper

@interface ExtensionActionsMenuHelper : NSObject
@property(nonatomic, strong) NSString* selectedAction;
@property(nonatomic, strong) NSString* selectedExtensionId;
@end

@implementation ExtensionActionsMenuHelper
- (void)pickExtensionAction:(NSMenuItem*)sender {
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  if (![payload isKindOfClass:[NSDictionary class]]) return;
  NSDictionary* dict = (NSDictionary*)payload;
  NSString* action = NativeString(dict[@"action"], @"");
  NSString* extensionId = NativeString(dict[@"extensionId"], @"");
  if (action.length == 0 || extensionId.length == 0) return;
  self.selectedAction = action;
  self.selectedExtensionId = extensionId;
}
@end

#pragma mark - Site Menu Helper

// Mirrors `ProfileMenuHelper` for the per-tab site / page-info menu shown
// by `<contentview>`'s address-bar trigger button. Each NSMenuItem's
// associated payload carries either:
//   - an NSString action token  → forwarded back to the renderer
//   - an NSSharingService       → performed in-process against `shareItems`
@interface SiteMenuHelper : NSObject
@property(nonatomic, strong) NSString* selectedAction;
@property(nonatomic, strong) NSArray* shareItems;
@end

@implementation SiteMenuHelper
- (void)pickSiteAction:(NSMenuItem*)sender {
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  if ([payload isKindOfClass:[NSString class]]) {
    self.selectedAction = (NSString*)payload;
  }
}

// Invokes the `NSSharingService` carried in the menu item's associated payload
// against the URL we captured at menu-build time. AppKit
// owns the share UI (compose sheet, AirDrop sheet, etc.), so we don't need
// to round-trip through the renderer.
- (void)performShareService:(NSMenuItem*)sender {
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  if (![payload isKindOfClass:[NSSharingService class]]) return;
  NSSharingService* service = (NSSharingService*)payload;
  NSArray* items = self.shareItems ?: @[];
  if (items.count == 0) return;
  if ([service canPerformWithItems:items]) {
    [service performWithItems:items];
  }
}
@end
