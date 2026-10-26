import AppKit
import MetalKit

/// One transparent native draw covers the claimed viewport. The shader changes
/// dot radius in a narrow travelling crest, without per-dot layers or timers.
final class RadiusNativeAgentDotFieldView: MTKView, MTKViewDelegate {
  private static let renderer = RadiusNativeAgentDotRenderer()
  private var startedAt: CFTimeInterval?
  private var windowObservers: [NSObjectProtocol] = []
  private var accessibilityObserver: NSObjectProtocol?
  private var reducedMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  private let fallback = CALayer()

  override var isOpaque: Bool { false }
  override var isFlipped: Bool { true }

  init(frame: NSRect) {
    super.init(frame: frame, device: Self.renderer?.device)
    colorPixelFormat = .bgra8Unorm
    clearColor = MTLClearColorMake(0, 0, 0, 0)
    framebufferOnly = true
    preferredFramesPerSecond = 30
    isPaused = true
    enableSetNeedsDisplay = true
    delegate = self
    layer?.isOpaque = false
    (layer as? CAMetalLayer)?.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
    layer?.cornerRadius = 8
    layer?.masksToBounds = true
    setAccessibilityElement(false)
    setAccessibilityHidden(true)
    if Self.renderer == nil {
      layer?.addSublayer(fallback)
    }
    accessibilityObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main
    ) { [weak self] _ in
      self?.setReducedMotion(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    }
  }

  required init(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  deinit {
    windowObservers.forEach { NotificationCenter.default.removeObserver($0) }
    if let accessibilityObserver { NSWorkspace.shared.notificationCenter.removeObserver(accessibilityObserver) }
  }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    windowObservers.forEach { NotificationCenter.default.removeObserver($0) }
    windowObservers.removeAll()
    if let window {
      for name in [NSWindow.didChangeOcclusionStateNotification, NSWindow.didMiniaturizeNotification,
        NSWindow.didDeminiaturizeNotification] {
        windowObservers.append(NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) {
          [weak self] _ in self?.updatePlayback()
        })
      }
    }
    updatePlayback()
  }

  override func viewDidHide() { super.viewDidHide(); updatePlayback() }
  override func viewDidUnhide() { super.viewDidUnhide(); updatePlayback() }

  override func setFrameSize(_ size: NSSize) {
    super.setFrameSize(size)
    if Self.renderer == nil, size.width > 0, size.height > 0 {
      let image = NSImage(size: size, flipped: true) { _ in
        guard let context = NSGraphicsContext.current?.cgContext else { return false }
        for y in stride(from: CGFloat(6), to: size.height, by: 12) {
          for x in stride(from: CGFloat(6), to: size.width, by: 12) {
            let opacity = RadiusNativeAgentDotRenderer.edgeOpacity(at: CGPoint(x: x, y: y), size: size)
            let angle = x * 0.009 + y * 0.007 - .pi
            let distance = abs(atan2(sin(angle), cos(angle)))
            let progress = min(1, max(0, (distance - 0.04) / (0.55 - 0.04)))
            let envelope = 1 - progress * progress * (3 - 2 * progress)
            let radius = 1.15 * sqrt(envelope)
            guard radius > 0 else { continue }
            context.setFillColor(NSColor(srgbRed: 0.49, green: 0.69, blue: 0.94, alpha: 0.42 * opacity * envelope).cgColor)
            context.fillEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
          }
        }
        return true
      }
      CATransaction.begin(); CATransaction.setDisableActions(true)
      fallback.frame = bounds
      fallback.contents = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
      CATransaction.commit()
    }
    updatePlayback()
  }

  func animateEntrance() {
    startedAt = CACurrentMediaTime()
    updatePlayback()
  }

  func setReducedMotion(_ value: Bool) {
    reducedMotion = value
    updatePlayback()
  }

  private func updatePlayback() {
    let visible = window?.isVisible == true && window?.isMiniaturized == false
      && window?.occlusionState.contains(.visible) == true && !isHiddenOrHasHiddenAncestor && !bounds.isEmpty
    let running = visible && startedAt != nil && !reducedMotion && Self.renderer != nil
    isPaused = !running
    enableSetNeedsDisplay = !running
    if visible && !running { needsDisplay = true }
  }

  func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
    if isPaused { needsDisplay = true }
  }

  func draw(in view: MTKView) {
    guard let renderer = Self.renderer, !bounds.isEmpty,
      let pass = currentRenderPassDescriptor, let drawable = currentDrawable else { return }
    let elapsed = startedAt.map { CACurrentMediaTime() - $0 } ?? 0
    let entrance = reducedMotion ? 1 : min(1, elapsed / (RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000))
    renderer.draw(pass: pass, size: bounds.size, drawableSize: drawableSize,
      time: elapsed, entrance: entrance, animated: !reducedMotion, drawable: drawable)
  }
}

/// The pipeline is compiled once and shared across claimed panes. The long
/// ambient cycle is intentionally independent of the 80 ms interaction token.
final class RadiusNativeAgentDotRenderer {
  // The central clear ellipse spans 68% of the pane in both dimensions.
  // Keep the falloff stationary while the dot sizes continue shimmering.
  private static let clearRadius = 0.68
  private static let edgeRadius = 1.08
  let device: MTLDevice
  private let queue: MTLCommandQueue
  private let pipeline: MTLRenderPipelineState

  static func edgeOpacity(at point: CGPoint, size: CGSize) -> CGFloat {
    guard size.width > 0, size.height > 0 else { return 0 }
    let distance = hypot(point.x / size.width * 2 - 1, point.y / size.height * 2 - 1)
    let t = min(1, max(0, (distance - clearRadius) / (edgeRadius - clearRadius)))
    return t * t * (3 - 2 * t)
  }

  init?() {
    guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { return nil }
    do {
      let library = try device.makeLibrary(source: Self.shader, options: nil)
      let descriptor = MTLRenderPipelineDescriptor()
      descriptor.vertexFunction = library.makeFunction(name: "agentDotVertex")
      descriptor.fragmentFunction = library.makeFunction(name: "agentDotFragment")
      descriptor.colorAttachments[0].pixelFormat = .bgra8Unorm
      pipeline = try device.makeRenderPipelineState(descriptor: descriptor)
      self.device = device
      self.queue = queue
    } catch {
      NSLog("Radius agent dot shader unavailable: %@", String(describing: error))
      return nil
    }
  }

  @discardableResult
  func draw(pass: MTLRenderPassDescriptor, size: CGSize, drawableSize: CGSize,
    time: Double, entrance: Double, animated: Bool, drawable: CAMetalDrawable? = nil) -> MTLCommandBuffer? {
    guard let buffer = queue.makeCommandBuffer(), let encoder = buffer.makeRenderCommandEncoder(descriptor: pass) else { return nil }
    // Two float4 values keep Swift/MSL layout identical, including alignment.
    var uniforms = [SIMD4<Float>(Float(size.width), Float(size.height), Float(drawableSize.width), Float(drawableSize.height)),
      SIMD4<Float>(Float(time.truncatingRemainder(dividingBy: 576)), Float(entrance), animated ? 1 : 0, 0)]
    encoder.setRenderPipelineState(pipeline)
    uniforms.withUnsafeMutableBytes { encoder.setFragmentBytes($0.baseAddress!, length: $0.count, index: 0) }
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    if let drawable { buffer.present(drawable) }
    buffer.commit()
    return buffer
  }

  private static let shader = """
    #include <metal_stdlib>
    using namespace metal;
    vertex float4 agentDotVertex(uint id [[vertex_id]]) {
      float2 p = float2((id << 1) & 2, id & 2);
      return float4(p * 2.0 - 1.0, 0, 1);
    }
    fragment float4 agentDotFragment(float4 position [[position]], constant float4 *u [[buffer(0)]]) {
      float2 point = position.xy * u[0].xy / u[0].zw;
      float2 center = (floor(point / 12.0) + 0.5) * 12.0;
      float t = u[1].x;
      // Match the selected Narrow crest preview: a 9.6-second diagonal wave,
      // with zero radius and opacity outside its narrow active envelope.
      // Reduced Motion freezes the same sparse pattern at its initial phase.
      float phase = 2.4 + t * u[1].z;
      float angle = dot(center, float2(0.009, 0.007)) - phase * (2.0 * M_PI_F / 9.6) - M_PI_F / 2.0;
      float envelope = 1.0 - smoothstep(0.04, 0.55, abs(atan2(sin(angle), cos(angle))));
      float radius = 1.15 * sqrt(envelope) * smoothstep(0.0, 1.0, u[1].y);
      float distance = length(point - center);
      float aa = max(0.25, fwidth(distance) * 0.5);
      float alpha = (1.0 - smoothstep(max(0.0, radius - aa), radius + aa, distance)) * 0.42 * envelope;
      // Feather the dots away from a broad clear center so page content stays
      // readable. Normalized coordinates preserve the opening in split panes.
      float centerDistance = length(point / u[0].xy * 2.0 - 1.0);
      alpha *= smoothstep(\(clearRadius), \(edgeRadius), centerDistance);
      if (radius <= 0.0) alpha = 0.0;
      // CAMetalLayer composites premultiplied alpha over the native blue wash.
      return float4(float3(0.49, 0.69, 0.94) * alpha, alpha);
    }
    """
}
