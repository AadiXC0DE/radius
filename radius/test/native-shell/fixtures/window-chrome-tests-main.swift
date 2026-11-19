import AppKit
import XCTest

@main
struct WindowChromeTestsMain {
  @MainActor
  static func main() {
    let suite = XCTestSuite(forTestCaseClass: RadiusNativeWindowChromeTests.self)
    suite.run()
    guard let run = suite.testRun, run.executionCount > 0 else { exit(2) }
    exit(run.hasSucceeded ? 0 : 1)
  }
}
