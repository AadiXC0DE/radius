// Scoped to the synchronous import dialog invocation, including its nested
// AppKit run loops. Use the same main-thread N-API callback pattern as NUX.
static void (^gBrowserImportEventCallback)(NSString*, double) = nil;

static void EmitChromeImportAccessEvent(NSString* outcome, double elapsedMs) {
  if (gBrowserImportEventCallback) gBrowserImportEventCallback(outcome, elapsedMs);
}
