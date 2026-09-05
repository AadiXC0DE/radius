#pragma once

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

// Shared styling for page/browser dialogs, password cards, and device choosers.
// Permission popovers retain their independent appearance.
namespace RadiusDialogStyle {
constexpr CGFloat width = 456.0;
constexpr CGFloat padding = 26.0;
constexpr CGFloat topPadding = 36.0;
constexpr CGFloat bottomPadding = 32.0;
constexpr CGFloat cornerRadius = 13.0;
constexpr CGFloat buttonHeight = 34.0;
constexpr CGFloat buttonRadius = 10.0;

inline NSColor* RGB(int r, int g, int b, CGFloat alpha = 1.0) {
  return [NSColor colorWithSRGBRed:r / 255.0 green:g / 255.0 blue:b / 255.0 alpha:alpha];
}
inline NSColor* background(BOOL dark) { return dark ? RGB(35, 36, 40) : RGB(252, 252, 253); }
inline NSColor* title(BOOL dark) { return dark ? RGB(241, 243, 245) : RGB(31, 35, 40); }
inline NSColor* detail(BOOL dark) { return [title(dark) colorWithAlphaComponent:0.72]; }
inline NSColor* border(BOOL dark) { return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.12] : RGB(31, 35, 40, 0.12); }
inline NSColor* input(BOOL dark) { return dark ? RGB(48, 49, 53) : RGB(235, 240, 241); }
inline NSColor* secondary(BOOL dark) { return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.08] : RGB(245, 245, 246); }
inline NSColor* primary(BOOL dark) { return dark ? RGB(241, 243, 245) : RGB(29, 29, 32); }
inline NSColor* primaryText(BOOL dark) { return dark ? RGB(29, 29, 32) : NSColor.whiteColor; }
inline NSColor* scrim(BOOL dark) { return dark ? RGB(2, 6, 23, 0.42) : RGB(15, 23, 42, 0.36); }
inline NSFont* titleFont() { return [NSFont systemFontOfSize:16 weight:NSFontWeightSemibold]; }
inline NSFont* bodyFont() { return [NSFont systemFontOfSize:14 weight:NSFontWeightRegular]; }
inline void card(NSView* view, BOOL dark) {
  view.wantsLayer = YES;
  view.layer.backgroundColor = background(dark).CGColor;
  view.layer.cornerRadius = cornerRadius;
  view.layer.cornerCurve = kCACornerCurveContinuous;
  view.layer.borderColor = border(dark).CGColor;
  view.layer.borderWidth = 1.0;
  view.layer.shadowColor = NSColor.blackColor.CGColor;
  view.layer.shadowOpacity = dark ? 0.38 : 0.28;
  view.layer.shadowRadius = 22.0;
  view.layer.shadowOffset = NSMakeSize(0, -10.0);
}
} // namespace RadiusDialogStyle
