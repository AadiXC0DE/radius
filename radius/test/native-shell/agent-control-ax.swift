import ApplicationServices
import Foundation

let pid = pid_t(CommandLine.arguments[1])!
let x = Float(CommandLine.arguments[2])!
let y = Float(CommandLine.arguments[3])!
let application = AXUIElementCreateApplication(pid)
var element: AXUIElement?
let status = AXUIElementCopyElementAtPosition(application, x, y, &element)
guard status == .success, let element else { fatalError("AX hit test failed: \(status.rawValue)") }
func value(_ key: CFString) -> String {
  var result: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, key, &result) == .success else { return "" }
  return result as? String ?? ""
}
let identifier = value(kAXIdentifierAttribute as CFString)
let role = value(kAXRoleAttribute as CFString)
if CommandLine.arguments.count > 4 {
  guard identifier == CommandLine.arguments[4] else { fatalError("Unexpected hit: \(role) \(identifier)") }
  guard AXUIElementPerformAction(element, kAXPressAction as CFString) == .success else { fatalError("Native button press failed") }
}
let data = try JSONSerialization.data(withJSONObject: ["identifier": identifier, "role": role])
print(String(data: data, encoding: .utf8)!)
