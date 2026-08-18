#pragma mark - Metal Hero View

static NSString* MetalHeroShaderSource() {
  NSString* path = SettingsAssetPath(@"settings/hero/metal_hero_shader.metal");
  if (path.length == 0) {
    NSLog(@"Metal hero shader source missing");
    return nil;
  }

  NSError* error = nil;
  NSString* source = [NSString stringWithContentsOfFile:path
                                               encoding:NSUTF8StringEncoding
                                                  error:&error];
  if (source.length == 0) {
    NSLog(@"Metal hero shader load error: %@", error);
    return nil;
  }

  return source;
}

@interface MetalHeroView : NSView
@property(nonatomic, strong) id<MTLDevice> device;
@property(nonatomic, strong) id<MTLCommandQueue> commandQueue;
@property(nonatomic, strong) id<MTLRenderPipelineState> pipelineState;
@property(nonatomic, strong) CAMetalLayer* metalLayer;
@property(nonatomic, strong) NSTimer* animTimer;
@property(nonatomic, assign) CFAbsoluteTime startTime;
@property(nonatomic, assign) float dragAngleX;
@property(nonatomic, assign) float dragAngleY;
@property(nonatomic, assign) NSPoint lastDragPoint;
@property(nonatomic, assign) BOOL isDragging;
@end

@implementation MetalHeroView

+ (Class)layerClass {
  return [CAMetalLayer class];
}

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;

  self.wantsLayer = YES;
  self.layer.cornerRadius = 14.0;
  self.layer.masksToBounds = YES;

  self.device = MTLCreateSystemDefaultDevice();
  if (!self.device) return self;

  self.metalLayer = [CAMetalLayer layer];
  self.metalLayer.device = self.device;
  self.metalLayer.pixelFormat = MTLPixelFormatBGRA8Unorm;
  self.metalLayer.framebufferOnly = YES;
  self.metalLayer.frame = self.bounds;
  self.metalLayer.contentsScale = self.window.backingScaleFactor ?: 2.0;
  self.metalLayer.cornerRadius = 14.0;
  self.metalLayer.masksToBounds = YES;
  [self.layer addSublayer:self.metalLayer];

  self.commandQueue = [self.device newCommandQueue];

  // Compile shader
  NSError* error = nil;
  NSString* shaderSource = MetalHeroShaderSource();
  if (shaderSource.length == 0) return self;

  id<MTLLibrary> library = [self.device newLibraryWithSource:shaderSource options:nil error:&error];
  if (!library) {
    NSLog(@"Metal shader compile error: %@", error);
    return self;
  }

  id<MTLFunction> vertexFunc = [library newFunctionWithName:@"vertexShader"];
  id<MTLFunction> fragmentFunc = [library newFunctionWithName:@"fragmentShader"];

  MTLRenderPipelineDescriptor* desc = [[MTLRenderPipelineDescriptor alloc] init];
  desc.vertexFunction = vertexFunc;
  desc.fragmentFunction = fragmentFunc;
  desc.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;

  self.pipelineState = [self.device newRenderPipelineStateWithDescriptor:desc error:&error];
  if (!self.pipelineState) {
    NSLog(@"Metal pipeline error: %@", error);
    return self;
  }

  self.startTime = CFAbsoluteTimeGetCurrent();

  // Render once immediately, then keep animating in common run loop modes so
  // modal panels continue to repaint the hero shader.
  [self renderFrame];
  self.animTimer = [NSTimer timerWithTimeInterval:1.0 / 60.0
                                           target:self
                                         selector:@selector(renderFrame)
                                         userInfo:nil
                                          repeats:YES];
  [[NSRunLoop mainRunLoop] addTimer:self.animTimer forMode:NSRunLoopCommonModes];

  return self;
}

- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  if (self.window) {
    self.metalLayer.contentsScale = self.window.backingScaleFactor;
  }
}

- (void)setFrameSize:(NSSize)newSize {
  [super setFrameSize:newSize];
  self.metalLayer.frame = self.bounds;
  self.metalLayer.drawableSize = NSMakeSize(
    newSize.width * (self.window.backingScaleFactor ?: 2.0),
    newSize.height * (self.window.backingScaleFactor ?: 2.0));
}

- (void)renderFrame {
  if (!self.pipelineState || !self.metalLayer) return;

  id<CAMetalDrawable> drawable = [self.metalLayer nextDrawable];
  if (!drawable) return;

  struct {
    float time;
    float dragX;
    float dragY;
  } uniforms;
  uniforms.time = (float)(CFAbsoluteTimeGetCurrent() - self.startTime);
  uniforms.dragX = self.dragAngleX;
  uniforms.dragY = self.dragAngleY;

  MTLRenderPassDescriptor* passDesc = [MTLRenderPassDescriptor renderPassDescriptor];
  passDesc.colorAttachments[0].texture = drawable.texture;
  passDesc.colorAttachments[0].loadAction = MTLLoadActionClear;
  passDesc.colorAttachments[0].storeAction = MTLStoreActionStore;
  passDesc.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1);

  id<MTLCommandBuffer> cmdBuf = [self.commandQueue commandBuffer];
  id<MTLRenderCommandEncoder> encoder = [cmdBuf renderCommandEncoderWithDescriptor:passDesc];

  [encoder setRenderPipelineState:self.pipelineState];
  [encoder setFragmentBytes:&uniforms length:sizeof(uniforms) atIndex:0];
  [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
  [encoder endEncoding];

  [cmdBuf presentDrawable:drawable];
  [cmdBuf commit];
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  return YES;
}

- (void)mouseDown:(NSEvent*)event {
  self.isDragging = YES;
  self.lastDragPoint = [self convertPoint:event.locationInWindow fromView:nil];
}

- (void)mouseDragged:(NSEvent*)event {
  if (!self.isDragging) return;
  NSPoint current = [self convertPoint:event.locationInWindow fromView:nil];
  float dx = current.x - self.lastDragPoint.x;
  float dy = current.y - self.lastDragPoint.y;
  self.dragAngleX += dx * 0.01;
  self.dragAngleY -= dy * 0.01;
  self.lastDragPoint = current;
}

- (void)mouseUp:(NSEvent*)event {
  self.isDragging = NO;
}

- (void)stopAnimation {
  [self.animTimer invalidate];
  self.animTimer = nil;
}

- (void)dealloc {
  [self stopAnimation];
}

@end
