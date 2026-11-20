import AppKit
import ScreenCaptureKit
import CoreMedia
import CoreVideo

// Test-only recorder: exact owned windows, fixed non-main lease, no cursor.
@available(macOS 15.0, *)
final class Recording: NSObject, SCRecordingOutputDelegate, SCStreamOutput, @unchecked Sendable {
  let lock = NSLock()
  var started = false, finished = false
  var error: Error?
  var times: [Double] = [], hashes = Set<UInt64>(), blackFrames = 0
  func recordingOutputDidStartRecording(_ output: SCRecordingOutput) { lock.lock(); started = true; lock.unlock() }
  func recordingOutputDidFinishRecording(_ output: SCRecordingOutput) { lock.lock(); finished = true; lock.unlock() }
  func recordingOutput(_ output: SCRecordingOutput, didFailWithError error: Error) { lock.lock(); self.error = error; finished = true; lock.unlock() }
  func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, buffer.isValid, let pixels = buffer.imageBuffer else { return }
    guard let attachments = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
          let rawStatus = attachments.first?[.status] as? Int, SCFrameStatus(rawValue: rawStatus) == .complete else { return }
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
    guard let address = CVPixelBufferGetBaseAddress(pixels) else { return }
    let bytes = address.assumingMemoryBound(to: UInt8.self)
    let strideBytes = CVPixelBufferGetBytesPerRow(pixels), height = CVPixelBufferGetHeight(pixels), width = CVPixelBufferGetWidth(pixels)
    var hash: UInt64 = 14695981039346656037, bright = 0
    for y in stride(from: 0, to: height, by: 8) {
      for x in stride(from: 0, to: width, by: 8) {
        let i = y * strideBytes + x * 4
        for c in 0..<3 { hash = (hash ^ UInt64(bytes[i+c])) &* 1099511628211 }
        if max(bytes[i], max(bytes[i+1], bytes[i+2])) > 12 { bright += 1 }
      }
    }
    lock.lock(); times.append(ProcessInfo.processInfo.systemUptime); hashes.insert(hash)
    if bright == 0 { blackFrames += 1 }
    lock.unlock()
  }
  func state() -> (Bool, Bool, Error?, [Double], Int, Int) { lock.lock(); defer { lock.unlock() }; return (started, finished, error, times, hashes.count, blackFrames) }
}

@main struct Capture {
  static func stopFailure(stopObserved: Bool) -> String? {
    stopObserved ? nil : "Capture timed out without a stop marker"
  }
  static func main() async throws {
    if CommandLine.arguments == [CommandLine.arguments[0], "--self-test-timeout-policy"] {
      precondition(stopFailure(stopObserved: false) != nil)
      precondition(stopFailure(stopObserved: true) == nil)
      print("PASS: missing stop fails; observed stop permits completion")
      return
    }
    guard #available(macOS 15.0, *), CGPreflightScreenCaptureAccess(), CommandLine.arguments.count == 3 else {
      throw NSError(domain: "capture run-directory capture-directory; needs existing Screen Recording permission", code: 1)
    }
    let run = URL(fileURLWithPath: CommandLine.arguments[1]), output = URL(fileURLWithPath: CommandLine.arguments[2])
    let running = try JSONSerialization.jsonObject(with: Data(contentsOf: run.appendingPathComponent("running.json"))) as! [String: Any]
    guard let display = running["display"] as? [String: Any], let id = display["id"] as? UInt32, let pid = running["pid"] as? Int32,
          CGDisplayIsMain(id) == 0, (CGDisplayCopyDisplayMode(id)?.refreshRate ?? 0) >= 100 else { throw NSError(domain: "No leased non-main 100Hz display", code: 2) }
    let movieURL = output.appendingPathComponent("video/segment-000.mov")
    guard !FileManager.default.fileExists(atPath: movieURL.path) else { throw NSError(domain: "Refusing overwrite", code: 3) }
    try FileManager.default.createDirectory(at: movieURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    var content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    guard let screen = content.displays.first(where: { $0.displayID == id }) else { throw NSError(domain: "Lease disappeared", code: 4) }
    let originalFrame = screen.frame, originalMain = CGMainDisplayID()
    var failures: [String] = [], seenWindowIDs = Set<UInt32>()
    func windows(_ content: SCShareableContent) -> [SCWindow] {
      if CGDisplayIsOnline(id) == 0 || CGDisplayIsMain(id) != 0 { failures.append("Lease offline or became main") }
      if CGMainDisplayID() != originalMain || content.displays.first(where: { $0.displayID == id })?.frame != originalFrame {
        failures.append("Display topology changed")
      }
      let owned = content.windows.filter { $0.owningApplication?.processID == pid && $0.frame.width >= 10 && $0.frame.height >= 10 }
      for window in owned {
        if !originalFrame.contains(window.frame) { failures.append("Owned window escaped lease: \(window.windowID)") }
        seenWindowIDs.insert(window.windowID)
      }
      if owned.isEmpty { failures.append("No exact owned visible window") }
      return owned
    }
    var included = windows(content)
    guard failures.isEmpty else { throw NSError(domain: failures.joined(separator: "; "), code: 5) }
    let config = SCStreamConfiguration()
    config.width = Int(screen.frame.width); config.height = Int(screen.frame.height)
    config.pixelFormat = kCVPixelFormatType_32BGRA
    config.minimumFrameInterval = CMTime(value: 1, timescale: 100); config.queueDepth = 8; config.showsCursor = false; config.capturesAudio = false
    let recording = Recording(), movie = SCRecordingOutputConfiguration()
    movie.outputURL = movieURL; movie.outputFileType = .mov; movie.videoCodecType = .h264
    let stream = SCStream(filter: SCContentFilter(display: screen, including: included), configuration: config, delegate: nil)
    try stream.addStreamOutput(recording, type: .screen, sampleHandlerQueue: .init(label: "t01-owned-window-capture"))
    try stream.addRecordingOutput(SCRecordingOutput(configuration: movie, delegate: recording))
    try await stream.startCapture()
    for _ in 0..<100 { if recording.state().0 && !recording.state().3.isEmpty { break }; try await Task.sleep(for: .milliseconds(20)) }
    guard recording.state().0 && !recording.state().3.isEmpty else { throw NSError(domain: "No complete frame", code: 6) }
    try Data("ready".utf8).write(to: output.appendingPathComponent("ready"), options: .withoutOverwriting)
    var stopObserved = false
    for _ in 0..<600 {
      if FileManager.default.fileExists(atPath: output.appendingPathComponent("stop").path) { stopObserved = true; break }
      try await Task.sleep(for: .milliseconds(100))
      content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
      let live = windows(content)
      if !failures.isEmpty { break }
      if Set(live.map { $0.windowID }) != Set(included.map { $0.windowID }) {
        included = live
        try await stream.updateContentFilter(SCContentFilter(display: screen, including: included))
      }
      if recording.state().5 > 0 { failures.append("Black complete frame"); break }
    }
    if let failure = stopFailure(stopObserved: stopObserved) { failures.append(failure) }
    try await stream.stopCapture()
    for _ in 0..<100 { if recording.state().1 { break }; try await Task.sleep(for: .milliseconds(20)) }
    let state = recording.state()
    if let error = state.2 { failures.append(String(describing: error)) }
    if !state.1 { failures.append("Recording did not finalize") }
    if state.3.isEmpty || state.4 == 0 { failures.append("No complete/unique frames") }
    if state.5 > 0 { failures.append("Black complete frame") }
    let report: [String: Any] = ["valid": failures.isEmpty, "failureReasons": Array(Set(failures)), "deliveredFrameCount": state.3.count,
      "visuallyUniqueFrameCount": state.4, "blackFrameCount": state.5, "displayID": id, "ownedPids": [pid], "ownedWindowIDs": Array(seenWindowIDs),
      "displayBounds": [originalFrame.origin.x, originalFrame.origin.y, originalFrame.width, originalFrame.height], "monotonicFrames": state.3,
      "segments": [["path": "video/segment-000.mov", "frameCount": state.3.count]],
      "scope": "Exact owned SCWindow IDs only on fixed non-main 100Hz leased display; reject topology changes, escaped windows and black complete frames; no cursor/audio",
      "uniqueFrameMethod": "FNV RGB samples on 8px grid"]
    try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]).write(to: output.appendingPathComponent("manifest.json"))
    if !failures.isEmpty { throw NSError(domain: failures.joined(separator: "; "), code: 7) }
  }
}
