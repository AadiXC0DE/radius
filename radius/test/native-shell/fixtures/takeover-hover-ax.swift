// Run only inside the coordinator-leased Tart guest, against the real packaged
// Radius PID with an already-claimed synthetic test page. This does not create
// an overlay or mutate app state. The pointer is moved on the guest display.
// Usage: RADIUS_TART_GUEST=1 takeover-hover-ax <radius-pid> <output-directory>
import AppKit
import ApplicationServices
import Foundation

guard ProcessInfo.processInfo.environment["RADIUS_TART_GUEST"] == "1",
  CommandLine.arguments.count == 3,
  let pid = pid_t(CommandLine.arguments[1]), pid > 0 else {
  fatalError("Requires an exclusively leased Tart guest, Radius PID, and output directory")
}
guard AXIsProcessTrusted() else { fatalError("Guest Accessibility permission is required") }
let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
let application = AXUIElementCreateApplication(pid)
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
var visited = 0
func find(_ element: AXUIElement, depth: Int = 0) -> AXUIElement? {
  visited += 1
  guard depth < 40, visited < 10_000 else { return nil }
  if attribute(element, kAXIdentifierAttribute) as? String == "radius.agent-control.take-control" {
    return element
  }
  for child in attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
    if let found = find(child, depth: depth + 1) { return found }
  }
  return nil
}
guard let button = find(application),
  let position = attribute(button, kAXPositionAttribute),
  let size = attribute(button, kAXSizeAttribute),
  CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else {
  fatalError("Real packaged Take over button not found; establish a claimed page first")
}
var origin = CGPoint.zero
var dimensions = CGSize.zero
guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
  AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
  dimensions.width > 0, dimensions.height > 0 else { fatalError("Button has no usable geometry") }
let bounds = CGRect(origin: origin, size: dimensions)
let center = CGPoint(x: bounds.midX, y: bounds.midY)
let away = CGPoint(x: max(1, bounds.minX - 40), y: bounds.midY)
func capture(_ name: String, pointer: CGPoint) throws {
  guard let event = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved,
    mouseCursorPosition: pointer, mouseButton: .left) else { fatalError("Cannot create guest pointer event") }
  event.post(tap: .cghidEventTap)
  // Evidence dwell, not an input delay or product animation duration.
  Thread.sleep(forTimeInterval: 2)
  let capture = Process()
  capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
  capture.arguments = ["-x", "-C", output.appendingPathComponent(name + ".png").path]
  try capture.run()
  capture.waitUntilExit()
  guard capture.terminationStatus == 0 else { fatalError("Guest screenshot failed") }
}
try capture("01-normal", pointer: away)
try capture("02-hover", pointer: center)
try capture("03-exit", pointer: away)
let report: [String: Any] = [
  "pid": pid, "button": "radius.agent-control.take-control",
  "bounds": ["x": bounds.minX, "y": bounds.minY, "width": bounds.width, "height": bounds.height],
  "frames": ["01-normal.png", "02-hover.png", "03-exit.png"],
  "reviewed": false, "claim": "Guest pointer hover only; visual review and release verification remain required",
]
try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
  .write(to: output.appendingPathComponent("hover-probe.json"))
print(output.path)
