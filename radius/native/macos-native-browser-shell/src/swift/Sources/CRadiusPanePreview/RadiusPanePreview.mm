#import "RadiusPanePreview.h"
// Share the actual tear-out card implementation, while giving this linked
// copy a distinct ObjC name when both native addons are loaded.
#define BSDragWindowPreviewView RadiusPaneTearOutCard
#include "../../../../../macos-tab-tearout-preview/src/preview_chrome.h"
#undef BSDragWindowPreviewView

NSView *RadiusPanePreviewCreate(CGRect frame, BOOL dark) {
  return [[RadiusPaneTearOutCard alloc] initWithFrame:frame image:nil sidebar:YES dark:dark];
}
void RadiusPanePreviewSetImage(NSView *view, NSImage *image) {
  [(RadiusPaneTearOutCard *)view setSnapshot:image];
}
