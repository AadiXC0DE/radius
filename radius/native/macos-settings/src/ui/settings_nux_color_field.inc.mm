// The NUX has one color point, so Tab leaves the field instead of cycling it.
@interface RadiusSettingsNuxColorField : RadiusSettingsColorField
@end
@implementation RadiusSettingsNuxColorField
- (void)keyDown:(NSEvent*)event {
  if(event.keyCode==48) {
    if(event.modifierFlags & NSEventModifierFlagShift)[self.window selectPreviousKeyView:self];
    else [self.window selectNextKeyView:self];
    return;
  }
  [super keyDown:event];
}
@end
