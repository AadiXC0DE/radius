@interface NuxBrowserImportBackdropView : FlippedView
@property(nonatomic, strong) NSImage* backdropImage;
@property(nonatomic, strong) NSImage* textureImage;
@property(nonatomic, copy) NSString* backdropImagePath;
@property(nonatomic, copy) NSString* textureImagePath;
- (void)configureWithBackdropImagePath:(NSString*)backdropImagePath
                      textureImagePath:(NSString*)textureImagePath;
@end

static NSImage* NuxBackdropAssetImage(NSString* explicitPath, NSString* settingsRelativePath, NSString* fallbackAccountAsset) {
  if (explicitPath.length > 0) {
    NSImage* explicitImage = [[NSImage alloc] initWithContentsOfFile:explicitPath];
    if (explicitImage) return explicitImage;
  }

  NSImage* settingsImage = SettingsAssetImage(settingsRelativePath);
  if (settingsImage) return settingsImage;

  return fallbackAccountAsset.length > 0 ? AccountHeroAssetImage(fallbackAccountAsset) : nil;
}

static void DrawNuxBackdropAspectFillImage(NSImage* image, NSRect destination, CGFloat fraction, NSCompositingOperation operation) {
  if (!image || image.size.width <= 0 || image.size.height <= 0) return;

  CGFloat sourceAspect = image.size.width / image.size.height;
  CGFloat destinationAspect = NSWidth(destination) / NSHeight(destination);
  NSRect source = NSMakeRect(0, 0, image.size.width, image.size.height);

  if (sourceAspect > destinationAspect) {
    CGFloat width = image.size.height * destinationAspect;
    source.origin.x = floor((image.size.width - width) / 2.0);
    source.size.width = width;
  } else {
    CGFloat height = image.size.width / destinationAspect;
    source.origin.y = floor((image.size.height - height) / 2.0);
    source.size.height = height;
  }

  [NSGraphicsContext saveGraphicsState];
  NSAffineTransform* transform = [NSAffineTransform transform];
  [transform translateXBy:0.0 yBy:NSMaxY(destination)];
  [transform scaleXBy:1.0 yBy:-1.0];
  [transform concat];
  NSRect flippedDestination = NSMakeRect(NSMinX(destination), 0.0, NSWidth(destination), NSHeight(destination));
  [image drawInRect:flippedDestination fromRect:source operation:operation fraction:fraction respectFlipped:NO hints:nil];
  [NSGraphicsContext restoreGraphicsState];
}

static const CGFloat NuxBackdropTextureOverlayFraction = 0.76;

@implementation NuxBrowserImportBackdropView

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.backdropImage = NuxBackdropAssetImage(@"", @"settings/nux/ocean-waves-auth.png", @"brand-imagery.png");
    self.textureImage = NuxBackdropAssetImage(@"", @"settings/nux/cardboard-paper-texture.png", @"cardboard-texture.png");
    self.wantsLayer = YES;
    self.layer.backgroundColor = HexColor(0xD6D0C7).CGColor;
  }
  return self;
}

- (void)configureWithBackdropImagePath:(NSString*)backdropImagePath
                      textureImagePath:(NSString*)textureImagePath {
  NSString* nextBackdropPath = backdropImagePath ?: @"";
  NSString* nextTexturePath = textureImagePath ?: @"";
  BOOL backdropChanged = ![self.backdropImagePath isEqualToString:nextBackdropPath];
  BOOL textureChanged = ![self.textureImagePath isEqualToString:nextTexturePath];
  if (!backdropChanged && !textureChanged) return;

  self.backdropImagePath = nextBackdropPath;
  self.textureImagePath = nextTexturePath;
  if (backdropChanged) {
    self.backdropImage = NuxBackdropAssetImage(nextBackdropPath, @"settings/nux/ocean-waves-auth.png", @"brand-imagery.png");
  }
  if (textureChanged) {
    self.textureImage = NuxBackdropAssetImage(nextTexturePath, @"settings/nux/cardboard-paper-texture.png", @"cardboard-texture.png");
  }
  self.needsDisplay = YES;
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSRect bounds = self.bounds;
  [HexColor(0xD6D0C7) setFill];
  NSRectFill(bounds);

  if (self.backdropImage) {
    DrawNuxBackdropAspectFillImage(self.backdropImage, bounds, 1.0, NSCompositingOperationSourceOver);
  }

  [[NSColor colorWithCalibratedWhite:1.0 alpha:0.10] setFill];
  NSRectFillUsingOperation(bounds, NSCompositingOperationSourceOver);

  if (self.textureImage) {
    NSRect textureSource = NSMakeRect(0, 0, self.textureImage.size.width, self.textureImage.size.height);
    [self.textureImage drawInRect:bounds
                         fromRect:textureSource
                        operation:NSCompositingOperationOverlay
                         fraction:NuxBackdropTextureOverlayFraction
                   respectFlipped:YES
                            hints:nil];
  }

  [[NSColor colorWithCalibratedWhite:0.0 alpha:0.04] setFill];
  NSRectFillUsingOperation(bounds, NSCompositingOperationSourceOver);
}

@end
