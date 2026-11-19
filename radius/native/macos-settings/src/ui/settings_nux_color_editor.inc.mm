// Embed the SAME full editor used by PreferencesWindowController.showSpaceColorMenu.
// This host adds scrolling only; it owns no alternative color controls or paint.
@interface RadiusSettingsNuxColorEditorHost : FlippedView
@property(nonatomic,strong) RadiusSettingsColorEditor* editor;
@property(nonatomic,strong) RadiusSettingsOverlayScrollView* scroll;
@property(nonatomic,copy) void (^onLookPreview)(NSDictionary* look);
@end
@implementation RadiusSettingsNuxColorEditorHost
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.identifier=@"nux-full-settings-color-editor";
  self.scroll=[[RadiusSettingsOverlayScrollView alloc] initWithFrame:self.bounds];
  self.scroll.drawsBackground=NO;self.scroll.hasVerticalScroller=YES;self.scroll.autohidesScrollers=YES;
  self.scroll.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;[self addSubview:self.scroll];
  self.editor=[[RadiusSettingsColorEditor alloc] initWithFrame:NSZeroRect];
  self.editor.colorsAndTextureOnly=YES;
  self.editor.field.tabExitsAfterLastPoint=YES;
  self.editor.field.accessibilityHelp=@"Drag a point or use arrow keys to change its color. Tab selects the next point, then moves to the next control; Shift-Tab goes back.";
  self.scroll.documentView=self.editor;
  __weak RadiusSettingsNuxColorEditorHost* weakSelf=self;
  self.editor.onSizeChange=^(NSSize size){RadiusSettingsNuxColorEditorHost* owner=weakSelf;owner.editor.frameSize=size;[owner layout];};
  self.editor.onLookPreview=^(NSDictionary* look){if(weakSelf.onLookPreview)weakSelf.onLookPreview(look);};
  // NUX edits are a draft. Only its Continue action persists the complete look.
  self.editor.onLookCommit=nil;
  return self;
}
- (void)layout {[super layout];self.scroll.frame=self.bounds;}
@end
