import AppKit
import MetalKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeAgentDotFieldTests: XCTestCase {
  func testShaderKeepsCenterClearWhileEdgesGrowAndShrink() throws {
    let renderer = try XCTUnwrap(RadiusNativeAgentDotRenderer(), "The shipping Metal shader must compile")
    let width = 640, height = 480
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
      width: width, height: height, mipmapped: false)
    descriptor.usage = [.renderTarget]
    descriptor.storageMode = .shared
    let texture = try XCTUnwrap(renderer.device.makeTexture(descriptor: descriptor))
    let pass = MTLRenderPassDescriptor()
    pass.colorAttachments[0].texture = texture
    pass.colorAttachments[0].loadAction = .clear
    pass.colorAttachments[0].storeAction = .store
    pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
    func render(_ time: Double, entrance: Double = 1, animated: Bool = true) throws -> [UInt8] {
      let size = CGSize(width: width, height: height)
      let buffer = try XCTUnwrap(renderer.draw(pass: pass, size: size, drawableSize: size,
        time: time, entrance: entrance, animated: animated))
      buffer.waitUntilCompleted()
      XCTAssertNil(buffer.error)
      var pixels = [UInt8](repeating: 0, count: width * height * 4)
      pixels.withUnsafeMutableBytes {
        texture.getBytes($0.baseAddress!, bytesPerRow: width * 4,
          from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
      }
      return pixels
    }
    let entrance = try render(0, entrance: 0)
    XCTAssertTrue(entrance.allSatisfy { $0 == 0 }, "Dots start at zero size")
    let first = try render(1)
    let later = try render(3)
    var growing = 0, shrinking = 0
    let cycle = try stride(from: 0.0, to: 9.6, by: 0.8).map { try render($0) }
    // The crest visits every edge during its cycle while most dots stay fully
    // absent at any one time. The central page remains readable throughout.
    for pixels in cycle {
      var visibleDots = 0, eligibleDots = 0
      for y in stride(from: 6, to: height, by: 12) {
        for x in stride(from: 6, to: width, by: 12) {
          let opacity = RadiusNativeAgentDotRenderer.edgeOpacity(at: .init(x: x, y: y), size: .init(width: width, height: height))
          if opacity > 0.15 {
            eligibleDots += 1
            if pixels[(y * width + x) * 4 + 3] > 5 { visibleDots += 1 }
          }
        }
      }
      XCTAssertLessThan(Double(visibleDots) / Double(eligibleDots), 0.30,
        "The selected crest must never turn into a dense field of visible dots")
    }
    for row in 0..<3 {
      for column in 0..<3 {
        var visible = 0
        for y in (row * height / 3)..<((row + 1) * height / 3) {
          for x in (column * width / 3)..<((column + 1) * width / 3) {
            let index = (y * width + x) * 4
            if row == 1 && column == 1 {
              XCTAssertEqual(first[index + 3], 0)
              XCTAssertEqual(later[index + 3], 0)
            }
            if cycle.contains(where: { $0[index + 3] > 5 }) { visible += 1 }
            if Int(later[index + 3]) - Int(first[index + 3]) > 10 { growing += 1 }
            if Int(first[index + 3]) - Int(later[index + 3]) > 10 { shrinking += 1 }
            XCTAssertGreaterThanOrEqual(first[index], first[index + 1], "The dot color stays blue")
            XCTAssertGreaterThanOrEqual(first[index + 1], first[index + 2])
          }
        }
        if row != 1 || column != 1 {
          XCTAssertGreaterThan(visible, 20, "The crest reaches every edge during its cycle")
        }
      }
    }
    XCTAssertGreaterThan(growing, 100, "Dots continue growing after the entrance ends")
    XCTAssertGreaterThan(shrinking, 100, "Other dots shrink at the same time")
    XCTAssertEqual(try render(1, animated: false), try render(9, animated: false), "Reduced Motion is static")
    let still = try render(1, animated: false)
    for y in (height / 3)..<(height * 2 / 3) {
      for x in (width / 3)..<(width * 2 / 3) {
        XCTAssertEqual(still[(y * width + x) * 4 + 3], 0, "Reduced Motion keeps the same clear center")
      }
    }
    XCTAssertEqual(try render(0), try render(576), "Long-running phase wrapping is seamless")

    if let directory = ProcessInfo.processInfo.environment["RADIUS_AGENT_DOT_FRAMES"] {
      try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
      for frame in 0..<180 {
        let pixels = try render(Double(frame) / 30)
        let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
          bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue).union(.byteOrder32Little),
          provider: CGDataProvider(data: Data(pixels) as CFData)!, decode: nil, shouldInterpolate: false,
          intent: .defaultIntent)!
        let bitmap = NSBitmapImageRep(cgImage: image)
        try bitmap.representation(using: .png, properties: [:])!.write(to:
          URL(fileURLWithPath: directory).appendingPathComponent(String(format: "frame-%03d.png", frame)))
      }
    }
  }

  @MainActor func testDetachedHiddenAndReducedMotionFieldsDoNotRunADrawLoop() {
    _ = NSApplication.shared
    let field = RadiusNativeAgentDotFieldView(frame: .init(x: 0, y: 0, width: 640, height: 480))
    field.animateEntrance()
    XCTAssertTrue(field.isPaused)
    let host = NSView(frame: field.bounds)
    host.addSubview(field)
    host.isHidden = true
    XCTAssertTrue(field.isPaused)
    field.setReducedMotion(true)
    XCTAssertTrue(field.isPaused)
    field.removeFromSuperview()
    XCTAssertTrue(field.isPaused)
  }
}
