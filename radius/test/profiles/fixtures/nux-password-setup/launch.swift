import AppKit
import Foundation

// No open -n, post-show relocation, or foreground activation. The exact returned
// PID is owned by this fixture; terminate it before releasing the display lease.
let environment = ProcessInfo.processInfo.environment
guard let directory = environment["NUX_FIXTURE_DIR"], CommandLine.arguments.count == 3 else { exit(2) }
let appURL = URL(fileURLWithPath: CommandLine.arguments[1])
let entry = CommandLine.arguments[2]
let configuration = NSWorkspace.OpenConfiguration()
configuration.activates = false
configuration.hides = true
configuration.createsNewApplicationInstance = true
configuration.allowsRunningApplicationSubstitution = false
configuration.promptsUserIfNeeded = false
configuration.addsToRecentItems = false
configuration.environment = environment
configuration.arguments = [entry, "--user-data-dir=\(directory)/user-data", "--use-mock-keychain", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--host-resolver-rules=MAP * ~NOTFOUND", "--enable-logging=file", "--log-file=\(directory)/electron.log"]
var application: NSRunningApplication?
var launchedPid: pid_t = -1
var launchDone = false
var launchFailed = false
var interrupted = false
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
let interrupt = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
termination.setEventHandler { interrupted = true }
interrupt.setEventHandler { interrupted = true }
termination.resume()
interrupt.resume()
NSWorkspace.shared.openApplication(at: appURL, configuration: configuration) { app, error in
  application = app
  launchedPid = app?.processIdentifier ?? -1
  launchFailed = error != nil || app == nil
  launchDone = true
  if let app { print("Fixture PID: \(app.processIdentifier)"); fflush(stdout) }
  if let app { try? String(app.processIdentifier).write(toFile: directory + "/launch-ready", atomically: true, encoding: .utf8) }
  if let error { fputs("\(error)\n", stderr) }
}
let deadline = Date().addingTimeInterval(60)
var completedAt: Date?
func processAlive() -> Bool { launchedPid > 0 && (kill(launchedPid, 0) == 0 || errno != ESRCH) }
while Date() < deadline && !interrupted {
  RunLoop.current.run(until: Date().addingTimeInterval(0.05))
  let requestPath = directory + "/capture-request.json"
  if let app = application, let data = try? Data(contentsOf: URL(fileURLWithPath: requestPath)),
     let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
     let name = request["name"] as? String, name.range(of: "^0[1-6]-[a-z-]+$", options: .regularExpression) != nil,
     let windowId = request["windowId"] as? UInt32 {
    try? FileManager.default.removeItem(atPath: requestPath)
    let windows = CGWindowListCopyWindowInfo(.optionIncludingWindow, windowId) as? [[String: Any]] ?? []
    let owned = windows.contains { ($0[kCGWindowOwnerPID as String] as? Int32) == app.processIdentifier }
    var status: Int32 = 92
    if owned {
      let capture = Process()
      capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
      capture.arguments = ["-x", "-o", "-l", String(windowId), directory + "/" + name + ".png"]
      do { try capture.run(); capture.waitUntilExit(); status = capture.terminationStatus } catch { status = 93 }
    }
    let result = try? JSONSerialization.data(withJSONObject: ["status": status, "ownedWindow": owned])
    try? result?.write(to: URL(fileURLWithPath: directory + "/" + name + ".capture.json"), options: .atomic)
  }
  if FileManager.default.fileExists(atPath: directory + "/result.json") && completedAt == nil { completedAt = Date() }
  if let completedAt, Date().timeIntervalSince(completedAt) > 2 { break }
  if launchDone && (launchFailed || !processAlive()) { break }
}
// .34 can stall inside app.exit even after all native windows are closed.
// Signal only the exact PID returned by this launch; never rediscover by name.
var forcedTermination = false
if processAlive() {
  kill(launchedPid, SIGTERM)
  let stop = Date().addingTimeInterval(3)
  while processAlive() && Date() < stop { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
  if processAlive() { forcedTermination = true; kill(launchedPid, SIGKILL) }
  let forcedStop = Date().addingTimeInterval(3)
  while processAlive() && Date() < forcedStop { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
}
let cleanup = try? JSONSerialization.data(withJSONObject: ["pid": launchedPid, "terminated": !processAlive(), "forcedTermination": forcedTermination])
try? cleanup?.write(to: URL(fileURLWithPath: directory + "/cleanup.json"), options: .atomic)
guard !launchFailed, !processAlive(),
      let data = try? Data(contentsOf: URL(fileURLWithPath: directory + "/result.json")),
      let report = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      report["passed"] as? Bool == true else { exit(1) }
print("Fixture process terminated; report passed.")
