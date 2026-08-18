// Agent-drive window mode for native (AppKit) windows.
//
// Automation harnesses drive Radius on a headless virtual display (see the
// drive-radius-on-virtual-display agent skill). Native windows must then avoid
// stealing OS focus from the user and should open directly on the virtual
// display instead of flashing on the user's screen. Two env vars, shared
// with the Electron main process (create-browser-window.ts):
//
//   BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION=1  -> never activate the app
//   BROWSER_SHELL_INITIAL_WINDOW_BOUNDS=x,y,w,h -> open windows inside this
//       rect (global CoreGraphics coordinates, as printed by the harness's
//       virtual-display helper)

static BOOL RadiusAgentWindowActivationSuppressed(void) {
  static BOOL suppressed = NO;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    const char *value = getenv("BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION");
    suppressed = (value != NULL && strcmp(value, "1") == 0);
  });
  return suppressed;
}

// Replacement for [NSApp activateIgnoringOtherApps:YES] at window-show sites.
static void RadiusAgentActivateApp(void) {
  if (RadiusAgentWindowActivationSuppressed()) return;
  [NSApp activateIgnoringOtherApps:YES];
}

// Move a window inside BROWSER_SHELL_INITIAL_WINDOW_BOUNDS (no-op when the
// env var is unset/invalid). Call after any -center so the harness placement
// wins. Env bounds use global CG coordinates (top-left origin); AppKit
// frames are bottom-left relative to the primary screen.
static void RadiusAgentApplyWindowPlacement(NSWindow *window) {
  if (window == nil) return;
  const char *raw = getenv("BROWSER_SHELL_INITIAL_WINDOW_BOUNDS");
  if (raw == NULL) return;
  int x = 0, y = 0, w = 0, h = 0;
  if (sscanf(raw, "%d,%d,%d,%d", &x, &y, &w, &h) != 4 || w <= 0 || h <= 0) return;
  NSScreen *primary = NSScreen.screens.firstObject;
  if (primary == nil) return;
  CGFloat primaryTop = NSMaxY(primary.frame);
  NSPoint origin;
  origin.x = (CGFloat)x + 20;
  origin.y = primaryTop - ((CGFloat)y + 40) - window.frame.size.height;
  [window setFrameOrigin:origin];
}
