#ifndef RADIUS_PASSWORD_SAVE_PROMPT_LIFECYCLE_H_
#define RADIUS_PASSWORD_SAVE_PROMPT_LIFECYCLE_H_

#import <AppKit/AppKit.h>

static inline BOOL BSPasswordPromptOwnerIsEligible(NSApplication* app,
                                                  NSWindow* parent) {
  return parent && app.isActive && !app.isHidden && parent.isVisible &&
      !parent.isMiniaturized && parent.isKeyWindow && app.keyWindow == parent;
}

static inline BOOL BSPasswordPromptAcceptsKeyEvent(NSApplication* app,
                                                  NSWindow* parent,
                                                  NSPanel* panel,
                                                  NSEvent* event) {
  // CapsLock, Function and NumericPad describe ordinary key events too;
  // only shortcut modifiers should prevent Enter/Escape from deciding.
  const NSEventModifierFlags shortcutModifiers = NSEventModifierFlagCommand |
      NSEventModifierFlagControl | NSEventModifierFlagOption | NSEventModifierFlagShift;
  return BSPasswordPromptOwnerIsEligible(app, parent) && panel.isVisible &&
      event.type == NSEventTypeKeyDown &&
      (event.window == parent || event.window == panel) &&
      (event.modifierFlags & shortcutModifiers) == 0;
}

// Password prompts end on owner departure. These observers never restore a
// panel: main/renderer translate dismiss to decline (Electron OnNoInteraction).
@interface BSPasswordPromptOwnerObservation : NSObject
@property(nonatomic, strong) NSNotificationCenter* center;
@property(nonatomic, strong) NSMutableArray* tokens;
@property(nonatomic, copy) void (^onDeparture)(void);
- (instancetype)initWithParent:(NSWindow*)parent
                   application:(NSApplication*)app
                        center:(NSNotificationCenter*)center
                   onDeparture:(void (^)(void))onDeparture;
- (void)invalidate;
@end

@implementation BSPasswordPromptOwnerObservation
- (instancetype)initWithParent:(NSWindow*)parent
                   application:(NSApplication*)app
                        center:(NSNotificationCenter*)center
                   onDeparture:(void (^)(void))onDeparture {
  self = [super init];
  if (!self) return nil;
  self.center = center;
  self.tokens = [NSMutableArray array];
  self.onDeparture = onDeparture;
  __weak BSPasswordPromptOwnerObservation* weakSelf = self;
  void (^depart)(NSNotification*) = ^(__unused NSNotification* note) {
    [weakSelf depart];
  };
  for (NSNotificationName name in @[
         NSWindowDidResignKeyNotification,
         NSWindowWillMiniaturizeNotification,
         NSWindowDidMiniaturizeNotification,
         NSWindowWillCloseNotification,
       ]) {
    [self.tokens addObject:[center addObserverForName:name object:parent
        queue:nil usingBlock:depart]];
  }
  for (NSNotificationName name in @[
         NSApplicationWillResignActiveNotification,
         NSApplicationDidResignActiveNotification,
         NSApplicationWillHideNotification,
         NSApplicationDidHideNotification,
       ]) {
    [self.tokens addObject:[center addObserverForName:name object:app
        queue:nil usingBlock:depart]];
  }
  __weak NSWindow* weakParent = parent;
  [self.tokens addObject:[center
      addObserverForName:NSWindowDidChangeOcclusionStateNotification
                  object:parent queue:nil
              usingBlock:^(__unused NSNotification* note) {
    // Being covered by another window is not the same as being ordered out.
    if (!weakParent.isVisible) [weakSelf depart];
  }]];
  return self;
}

- (void)depart {
  void (^callback)(void) = self.onDeparture;
  [self invalidate];
  if (callback) callback();
}

- (void)invalidate {
  self.onDeparture = nil;
  for (id token in self.tokens) [self.center removeObserver:token];
  [self.tokens removeAllObjects];
}

- (void)dealloc {
  [self invalidate];
}
@end

#endif  // RADIUS_PASSWORD_SAVE_PROMPT_LIFECYCLE_H_
