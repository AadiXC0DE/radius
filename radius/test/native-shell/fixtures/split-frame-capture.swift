import AppKit
import CoreMedia
import CoreVideo
import ScreenCaptureKit

// Test-only WindowServer capture. Never captures the desktop or another app,
// moves a window, activates an app, or posts input. The caller owns the display.
final class Frames: NSObject, SCStreamOutput, @unchecked Sendable {
  struct Frame {
    let time: Double
    let received: Double
    let width: Int
    let height: Int
    let pixels: Data
  }
  let lock = NSLock()
  var frames: [Frame] = []
  var callbacks: [[String: Any]] = []
  let directory: URL
  init(directory: URL) { self.directory = directory }
  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
    of type: SCStreamOutputType) {
    guard type == .screen, sample.isValid,
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]],
      let status = attachments.first?[.status] as? Int else { return }
    lock.lock()
    callbacks.append(["time": CMTimeGetSeconds(sample.presentationTimeStamp),
      "received": ProcessInfo.processInfo.systemUptime, "status": status])
    lock.unlock()
    guard status == SCFrameStatus.complete.rawValue,
      let buffer = sample.imageBuffer else { return }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return }
    let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer)
    let stride = CVPixelBufferGetBytesPerRow(buffer)
    var pixels = Data(count: width * height * 4)
    pixels.withUnsafeMutableBytes { bytes in
      for y in 0..<height {
        memcpy(bytes.baseAddress!.advanced(by: y * width * 4), base.advanced(by: y * stride), width * 4)
      }
    }
    lock.lock()
    frames.append(.init(time: CMTimeGetSeconds(sample.presentationTimeStamp),
      received: ProcessInfo.processInfo.systemUptime, width: width, height: height, pixels: pixels))
    // One pre-roll signal only: keep disk IO out of the measured interval.
    if frames.count == 30 {
      try? Data("30".utf8).write(to: directory.appendingPathComponent("progress"))
    }
    lock.unlock()
  }
  func save(_ directory: URL) throws {
    lock.lock(); let captured = frames; let delivered = callbacks; lock.unlock()
    var manifest: [[String: Any]] = []
    for (index, frame) in captured.enumerated() {
      let name = String(format: "frame-%04d.png", index)
      let provider = CGDataProvider(data: frame.pixels as CFData)!
      let image = CGImage(width: frame.width, height: frame.height, bitsPerComponent: 8,
        bitsPerPixel: 32, bytesPerRow: frame.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: [.byteOrder32Little, CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue)],
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
      try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
        .write(to: directory.appendingPathComponent(name))
      manifest.append(["image": name, "time": frame.time, "received": frame.received,
        "width": frame.width, "height": frame.height])
    }
    try JSONSerialization.data(withJSONObject: manifest).write(to: directory.appendingPathComponent("frames.json"))
    try JSONSerialization.data(withJSONObject: delivered).write(to: directory.appendingPathComponent("callbacks.json"))
  }
}

@main struct Capture {
  static func main() async throws {
    let activity = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
      reason: "Measure native split compositor frames without App Nap")
    defer { ProcessInfo.processInfo.endActivity(activity) }
    let arguments = CommandLine.arguments
    guard (4...5).contains(arguments.count), let pid = Int32(arguments[1]), let displayID = UInt32(arguments[2]),
      CGPreflightScreenCaptureAccess() else { fatalError("Expected owned PID, leased display ID, output directory, and Screen Recording permission") }
    let requestedWindow = arguments.count == 5 ? UInt32(arguments[4]) : nil
    if arguments.count == 5 && requestedWindow == nil { fatalError("Invalid owned window ID") }
    let directory = URL(fileURLWithPath: arguments[3])
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    let bounds = CGDisplayBounds(displayID)
    guard let window = content.windows.first(where: {
      $0.owningApplication?.processID == pid && $0.frame.width >= (requestedWindow == nil ? 700 : 100) && bounds.contains($0.frame)
        && (requestedWindow == nil || $0.windowID == requestedWindow)
    }), let mode = CGDisplayCopyDisplayMode(displayID), mode.refreshRate >= 99 else {
      fatalError("Owned fixture window must be wholly on the leased 100 Hz display")
    }
    let configuration = SCStreamConfiguration()
    // A half-DIP raster is sufficient for whole-pane transparency, while
    // avoiding full-retina readback pressure during the transition under test.
    configuration.width = Int(window.frame.width / 2)
    configuration.height = Int(window.frame.height / 2)
    configuration.minimumFrameInterval = CMTime(value: 1, timescale: 100)
    configuration.queueDepth = 8
    configuration.pixelFormat = kCVPixelFormatType_32BGRA
    configuration.showsCursor = false
    configuration.capturesAudio = false
    configuration.ignoreShadowsSingleWindow = true
    // Desktop-independent capture expands to an AppKit window group when its
    // child card crosses an edge. That changes the raster scale mid-drag and
    // invalidates pixel comparisons. Capture only this owned window (and its
    // children for main-window captures), cropped to stable window bounds.
    // Display-including capture excludes desktop and all unrelated windows.
    guard let display = content.displays.first(where: { $0.displayID == displayID }) else {
      fatalError("Leased display missing from shareable content")
    }
    let filter = SCContentFilter(display: display, including: [window])
    configuration.includeChildWindows = window.frame.width >= 700
    configuration.sourceRect = window.frame.offsetBy(dx: -bounds.minX, dy: -bounds.minY)
    let frames = Frames(directory: directory)
    let stream = SCStream(filter: filter, configuration: configuration, delegate: nil)
    try stream.addStreamOutput(frames, type: .screen,
      sampleHandlerQueue: DispatchQueue(label: "split-frame-capture", qos: .userInteractive))
    try await stream.startCapture()
    try Data("ready".utf8).write(to: directory.appendingPathComponent("ready"))
    _ = await Task.detached { readLine() }.value
    try await stream.stopCapture()
    try frames.save(directory)
  }
}
