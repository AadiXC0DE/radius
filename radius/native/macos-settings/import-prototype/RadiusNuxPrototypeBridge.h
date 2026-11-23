#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif
// AppKit main thread only. Keep the image loaded for the lifetime of its views.
// Create returns a retained NSView. Adopt with __bridge_transfer or call Release.
void* RadiusNuxPrototypeCreate(double width, double height);
void RadiusNuxPrototypeUpdate(void* view, int32_t beat, const char* hex);
void RadiusNuxPrototypeGetContentFrame(void* view, double* x, double* y, double* width, double* height);
void RadiusNuxPrototypeRelease(void* view);
// Metadata-only creation never configures synthetic fixtures, even initially.
// NULL/malformed workspace JSON clears to an empty preview; no URL fetching.
void* RadiusNuxPrototypeCreateWithWorkspaceJSON(double width, double height, const char* json);
void RadiusNuxPrototypeUpdateWorkspaceJSON(void* view, const char* json);
int32_t RadiusNuxPrototypeConfigureLook(void* view, const char* json);
#ifdef __cplusplus
}
#endif

#ifdef __OBJC__
#import <AppKit/AppKit.h>
// Runtime class is NSClassFromString(@"RadiusNuxPrototypeView"). No link-time
// dependency is necessary; dlopen the sibling dylib first. Selectors available:
// -initWithFrame:, -configureWithBeat:hex:, -contentFrame, -sidebarView,
// -nativeBlankPageView, -beat, -accentHex. NSView resizing is handled normally.
// Read-only packaging diagnostics: -resourceDirectoryURL, -fixtureFaviconCount.
#endif
