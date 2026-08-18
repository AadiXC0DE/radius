#pragma mark - NUX launch overlay

// Keep these values in parity with website/src/app/tools/nux-grid/NuxGridStudio.tsx.
static const CGFloat RadiusNuxLaunchOverlayCellSize = 32.0;
static const CFTimeInterval RadiusNuxLaunchOverlayLeadInDuration = 0.5;
static const CFTimeInterval RadiusNuxLaunchOverlayFillDuration = 2.25;
static const CGFloat RadiusNuxLaunchOverlayFillAcceleration = 1.35;
static const CGFloat RadiusNuxLaunchOverlayScrimOpacity = 0.48;
static const CFTimeInterval RadiusNuxLaunchOverlayScrimFadeInDuration = 0.28;
static const CFTimeInterval RadiusNuxLaunchOverlayFullHoldDuration = 0.75;
static const CFTimeInterval RadiusNuxLaunchOverlayTrimDuration = 2.75;
static const CFTimeInterval RadiusNuxLaunchOverlayHandoffDuration = 0.38;
static const CFTimeInterval RadiusNuxLaunchOverlayScrimDismissDuration = 0.48;
static const uint32_t RadiusNuxLaunchOverlayFillSalt = 0x2F6E2B1Du;
static const uint32_t RadiusNuxLaunchOverlayTrimSalt = 0xD17A6E3Bu;

static const CFTimeInterval RadiusNuxLaunchOverlayTrimStart =
  RadiusNuxLaunchOverlayLeadInDuration +
  RadiusNuxLaunchOverlayFillDuration +
  RadiusNuxLaunchOverlayFullHoldDuration;
static const CFTimeInterval RadiusNuxLaunchOverlayTotalDuration =
  RadiusNuxLaunchOverlayTrimStart + RadiusNuxLaunchOverlayTrimDuration;

static NSString* RadiusNuxLaunchOverlayShaderSource(void) {
  static NSString* source = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    const char* metalSource = R"METAL(
#include <metal_stdlib>
using namespace metal;

struct NuxLaunchVertexOut {
  float4 position [[position]];
  float2 uv;
};

struct NuxLaunchUniforms {
  float time;
  float viewportWidth;
  float viewportHeight;
  float targetX;
  float targetY;
  float targetWidth;
  float targetHeight;
  float cellSize;
  float fillAcceleration;
  float handoffProgress;
};

vertex NuxLaunchVertexOut nuxLaunchVertex(uint vertexId [[vertex_id]]) {
  NuxLaunchVertexOut out;
  out.uv = float2((vertexId << 1) & 2, vertexId & 2);
  out.position = float4(out.uv * 2.0 - 1.0, 0.0, 1.0);
  out.uv.y = 1.0 - out.uv.y;
  return out;
}

uint nuxLaunchCellHash(int column, int row, uint salt) {
  uint x = uint(column) * 0x9E3779B1u;
  uint y = uint(row) * 0x85EBCA77u;
  uint value = x ^ y ^ salt;
  value ^= value >> 16;
  value *= 0x7FEB352Du;
  value ^= value >> 15;
  value *= 0x846CA68Bu;
  value ^= value >> 16;
  return value;
}

float nuxLaunchOrder(uint hash) {
  return float(hash) / 4294967295.0;
}

float3 nuxLaunchPalette(uint variant) {
  switch (variant % 4u) {
    case 0u: return float3(0.30, 0.45, 0.55);
    case 1u: return float3(0.66, 0.38, 0.25);
    case 2u: return float3(0.48, 0.50, 0.31);
    default: return float3(0.56, 0.43, 0.54);
  }
}

fragment float4 nuxLaunchFragment(
    NuxLaunchVertexOut in [[stage_in]],
    constant NuxLaunchUniforms& uniforms [[buffer(0)]]) {
  const float2 viewportSize = float2(uniforms.viewportWidth, uniforms.viewportHeight);
  const float2 targetOrigin = float2(uniforms.targetX, uniforms.targetY);
  const float2 targetSize = float2(uniforms.targetWidth, uniforms.targetHeight);
  const float2 point = in.uv * viewportSize;
  const float2 relativePoint = (point - targetOrigin) / uniforms.cellSize;
  const int column = int(floor(relativePoint.x));
  const int row = int(floor(relativePoint.y));
  const float2 cellOrigin = targetOrigin + float2(float(column), float(row)) * uniforms.cellSize;
  const float2 localPoint = point - cellOrigin;

  const float linearFillProgress = clamp((uniforms.time - 0.5) / 2.25, 0.0, 1.0);
  const float fillProgress = pow(linearFillProgress, uniforms.fillAcceleration);
  const float revealOrder = nuxLaunchOrder(nuxLaunchCellHash(column, row, 0x2F6E2B1Du));
  if (fillProgress <= 0.0 || fillProgress < revealOrder) {
    discard_fragment();
  }

  const float trimProgress = clamp((uniforms.time - 3.5) / 2.75, 0.0, 1.0);
  const bool insideTarget =
    point.x >= targetOrigin.x && point.x < targetOrigin.x + targetSize.x &&
    point.y >= targetOrigin.y && point.y < targetOrigin.y + targetSize.y;
  if (!insideTarget) {
    const float trimOrder = nuxLaunchOrder(nuxLaunchCellHash(column, row, 0xD17A6E3Bu));
    if (trimProgress >= trimOrder) {
      discard_fragment();
    }
  }

  float3 color = float3(26.0 / 255.0);
  // Keep the target pixels opaque until the foreground NUX window has fully
  // faded in. Fading both layers together exposes the dimmed desktop between
  // them and creates a visible lighting pulse at the handoff midpoint.
  const float contentAlpha = 1.0;
  const uint patternSeed = nuxLaunchCellHash(column, row, 0x51F15EEDu);
  if ((patternSeed % 100u) >= 42u) {
    return float4(color, contentAlpha);
  }

  const uint kind = nuxLaunchCellHash(column, row, 0x00A17E57u) % 12u;
  const bool insideInset =
    localPoint.x >= 1.0 && localPoint.x < uniforms.cellSize - 1.0 &&
    localPoint.y >= 1.0 && localPoint.y < uniforms.cellSize - 1.0;

  if (kind <= 1u && insideInset) {
    color = mix(color, nuxLaunchPalette(patternSeed), 0.24);
  } else if (kind == 2u) {
    const float2 ditherPoint = localPoint - float2(2.0);
    const int dotX = int(floor(ditherPoint.x / 5.0));
    const int dotY = int(floor(ditherPoint.y / 5.0));
    const float2 withinDot = ditherPoint - float2(float(dotX), float(dotY)) * 5.0;
    const bool inDitherGrid = dotX >= 0 && dotX < 6 && dotY >= 0 && dotY < 6;
    const bool checkerOn = ((dotX + dotY + int(patternSeed & 1u)) % 2) == 0;
    const bool inDot = withinDot.x >= 0.0 && withinDot.x < 3.0 && withinDot.y >= 0.0 && withinDot.y < 3.0;
    if (inDitherGrid && checkerOn && inDot) {
      color = mix(color, float3(1.0), 0.09);
    }
  }

  const bool onBorder =
    localPoint.x < 1.0 || localPoint.x >= uniforms.cellSize - 1.0 ||
    localPoint.y < 1.0 || localPoint.y >= uniforms.cellSize - 1.0;
  if (onBorder) {
    color = mix(color, float3(1.0), 0.08);
  }

  return float4(color, contentAlpha);
}
)METAL";
    source = [NSString stringWithUTF8String:metalSource];
  });
  return source;
}

@interface RadiusNuxLaunchOverlayView : NSView
@property(nonatomic, readonly) BOOL ready;
@property(nonatomic, copy) dispatch_block_t onHandoffStart;
@property(nonatomic, copy) dispatch_block_t onCompletion;
- (instancetype)initWithFrame:(NSRect)frame targetRect:(NSRect)targetRect;
- (void)startAnimation;
- (void)stopAnimation;
@end

@interface RadiusNuxLaunchOverlayView ()
@property(nonatomic, strong) id<MTLDevice> device;
@property(nonatomic, strong) id<MTLCommandQueue> commandQueue;
@property(nonatomic, strong) id<MTLRenderPipelineState> pipelineState;
@property(nonatomic, strong) CAMetalLayer* metalLayer;
@property(nonatomic, strong) NSTimer* animationTimer;
@property(nonatomic, assign) NSRect targetRect;
@property(nonatomic, assign) CFAbsoluteTime startTime;
@property(nonatomic, assign) CFAbsoluteTime handoffStartTime;
@property(nonatomic, assign) BOOL handoffStarted;
@property(nonatomic, assign) BOOL completionScheduled;
@property(nonatomic, readwrite) BOOL ready;
@end

@implementation RadiusNuxLaunchOverlayView

- (BOOL)isFlipped {
  return YES;
}

- (BOOL)isOpaque {
  return NO;
}

- (instancetype)initWithFrame:(NSRect)frame targetRect:(NSRect)targetRect {
  self = [super initWithFrame:frame];
  if (!self) return nil;

  self.targetRect = targetRect;
  self.wantsLayer = YES;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.layer.opaque = NO;

  self.device = MTLCreateSystemDefaultDevice();
  if (!self.device) {
    NSLog(@"[browser-shell:nux] launch overlay unavailable: Metal device missing");
    return self;
  }

  self.metalLayer = [CAMetalLayer layer];
  self.metalLayer.device = self.device;
  self.metalLayer.pixelFormat = MTLPixelFormatBGRA8Unorm;
  self.metalLayer.framebufferOnly = YES;
  self.metalLayer.opaque = NO;
  self.metalLayer.backgroundColor = NSColor.clearColor.CGColor;
  self.metalLayer.frame = self.bounds;
  self.metalLayer.autoresizingMask = kCALayerWidthSizable | kCALayerHeightSizable;
  [self.layer addSublayer:self.metalLayer];

  NSError* error = nil;
  id<MTLLibrary> library = [self.device newLibraryWithSource:RadiusNuxLaunchOverlayShaderSource()
                                                     options:nil
                                                       error:&error];
  if (!library) {
    NSLog(@"[browser-shell:nux] launch overlay shader compile failed: %@", error);
    return self;
  }

  id<MTLFunction> vertexFunction = [library newFunctionWithName:@"nuxLaunchVertex"];
  id<MTLFunction> fragmentFunction = [library newFunctionWithName:@"nuxLaunchFragment"];
  if (!vertexFunction || !fragmentFunction) {
    NSLog(@"[browser-shell:nux] launch overlay shader functions missing");
    return self;
  }

  MTLRenderPipelineDescriptor* descriptor = [[MTLRenderPipelineDescriptor alloc] init];
  descriptor.vertexFunction = vertexFunction;
  descriptor.fragmentFunction = fragmentFunction;
  descriptor.colorAttachments[0].pixelFormat = self.metalLayer.pixelFormat;
  self.pipelineState = [self.device newRenderPipelineStateWithDescriptor:descriptor error:&error];
  if (!self.pipelineState) {
    NSLog(@"[browser-shell:nux] launch overlay pipeline creation failed: %@", error);
    return self;
  }

  self.commandQueue = [self.device newCommandQueue];
  self.ready = self.commandQueue != nil;
  return self;
}

- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  [self updateDrawableGeometry];
}

- (void)setFrameSize:(NSSize)newSize {
  [super setFrameSize:newSize];
  [self updateDrawableGeometry];
}

- (void)updateDrawableGeometry {
  if (!self.metalLayer) return;
  CGFloat scale = self.window.backingScaleFactor;
  if (scale <= 0.0) scale = NSScreen.mainScreen.backingScaleFactor;
  if (scale <= 0.0) scale = 2.0;
  self.metalLayer.contentsScale = scale;
  self.metalLayer.frame = self.bounds;
  self.metalLayer.drawableSize = CGSizeMake(NSWidth(self.bounds) * scale, NSHeight(self.bounds) * scale);
}

- (void)startAnimation {
  if (!self.ready || self.animationTimer) return;
  self.startTime = CFAbsoluteTimeGetCurrent();
  self.handoffStartTime = 0.0;
  self.handoffStarted = NO;
  self.completionScheduled = NO;
  [self renderFrame];
  self.animationTimer = [NSTimer timerWithTimeInterval:1.0 / 60.0
                                                target:self
                                              selector:@selector(renderFrame)
                                              userInfo:nil
                                               repeats:YES];
  [[NSRunLoop mainRunLoop] addTimer:self.animationTimer forMode:NSRunLoopCommonModes];
}

- (void)renderFrame {
  if (!self.ready || !self.pipelineState || !self.commandQueue || !self.metalLayer) return;

  CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
  CFTimeInterval elapsed = MAX(0.0, now - self.startTime);
  if (!self.handoffStarted && elapsed >= RadiusNuxLaunchOverlayTotalDuration) {
    self.handoffStarted = YES;
    self.handoffStartTime = now;
    dispatch_block_t handoffStart = self.onHandoffStart;
    self.onHandoffStart = nil;
    if (handoffStart) handoffStart();
  }
  CGFloat handoffProgress = self.handoffStarted
                              ? MIN(1.0, MAX(0.0, (now - self.handoffStartTime) / RadiusNuxLaunchOverlayHandoffDuration))
                              : 0.0;

  id<CAMetalDrawable> drawable = [self.metalLayer nextDrawable];
  if (!drawable) return;

  struct {
    float time;
    float viewportWidth;
    float viewportHeight;
    float targetX;
    float targetY;
    float targetWidth;
    float targetHeight;
    float cellSize;
    float fillAcceleration;
    float handoffProgress;
  } uniforms;
  uniforms.time = (float)MIN(elapsed, RadiusNuxLaunchOverlayTotalDuration);
  uniforms.viewportWidth = (float)NSWidth(self.bounds);
  uniforms.viewportHeight = (float)NSHeight(self.bounds);
  uniforms.targetX = (float)NSMinX(self.targetRect);
  uniforms.targetY = (float)NSMinY(self.targetRect);
  uniforms.targetWidth = (float)NSWidth(self.targetRect);
  uniforms.targetHeight = (float)NSHeight(self.targetRect);
  uniforms.cellSize = (float)RadiusNuxLaunchOverlayCellSize;
  uniforms.fillAcceleration = (float)RadiusNuxLaunchOverlayFillAcceleration;
  uniforms.handoffProgress = (float)handoffProgress;

  MTLRenderPassDescriptor* pass = [MTLRenderPassDescriptor renderPassDescriptor];
  pass.colorAttachments[0].texture = drawable.texture;
  pass.colorAttachments[0].loadAction = MTLLoadActionClear;
  pass.colorAttachments[0].storeAction = MTLStoreActionStore;
  pass.colorAttachments[0].clearColor = MTLClearColorMake(0.0, 0.0, 0.0, 0.0);

  id<MTLCommandBuffer> commandBuffer = [self.commandQueue commandBuffer];
  id<MTLRenderCommandEncoder> encoder = [commandBuffer renderCommandEncoderWithDescriptor:pass];
  [encoder setRenderPipelineState:self.pipelineState];
  [encoder setFragmentBytes:&uniforms length:sizeof(uniforms) atIndex:0];
  [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
  [encoder endEncoding];
  [commandBuffer presentDrawable:drawable];

  if (handoffProgress >= 1.0 && !self.completionScheduled) {
    self.completionScheduled = YES;
    [self.animationTimer invalidate];
    self.animationTimer = nil;
    __weak RadiusNuxLaunchOverlayView* weakSelf = self;
    [commandBuffer addCompletedHandler:^(__unused id<MTLCommandBuffer> completedBuffer) {
      dispatch_async(dispatch_get_main_queue(), ^{
        RadiusNuxLaunchOverlayView* strongSelf = weakSelf;
        if (!strongSelf || !strongSelf.completionScheduled) return;
        dispatch_block_t completion = strongSelf.onCompletion;
        strongSelf.onCompletion = nil;
        if (completion) completion();
      });
    }];
  }

  [commandBuffer commit];
}

- (void)stopAnimation {
  [self.animationTimer invalidate];
  self.animationTimer = nil;
  self.completionScheduled = NO;
  self.handoffStarted = NO;
  self.onHandoffStart = nil;
  self.onCompletion = nil;
}

- (void)dealloc {
  [self stopAnimation];
}

@end
