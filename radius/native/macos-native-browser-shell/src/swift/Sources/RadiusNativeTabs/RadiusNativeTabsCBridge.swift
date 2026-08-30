import AppKit
import Foundation

public typealias RadiusNativeTabsIntentCallback = @convention(c) (
  UnsafePointer<CChar>?,
  UnsafeMutableRawPointer?
) -> Void

private func onMain<T>(_ operation: @MainActor @escaping () -> T) -> T {
  if Thread.isMainThread {
    return MainActor.assumeIsolated(operation)
  }
  return DispatchQueue.main.sync {
    MainActor.assumeIsolated(operation)
  }
}

private func decodeState(_ json: UnsafePointer<CChar>?) -> RadiusNativeBrowserShellState? {
  guard let json else { return nil }
  let value = String(cString: json)
  guard let data = value.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: data)
}

@_cdecl("RadiusNativeTabsCreate")
public func radiusNativeTabsCreate(
  _ sourceViewPointer: UnsafeMutableRawPointer?,
  _ stateJSON: UnsafePointer<CChar>?,
  _ callback: RadiusNativeTabsIntentCallback?,
  _ callbackContext: UnsafeMutableRawPointer?
) -> UnsafeMutableRawPointer? {
  guard let sourceViewPointer,
        let state = decodeState(stateJSON),
        let callback else {
    return nil
  }
  return onMain {
    let sourceView = Unmanaged<NSView>.fromOpaque(sourceViewPointer).takeUnretainedValue()
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: state
    ) { payload in
      guard JSONSerialization.isValidJSONObject(payload),
            let data = try? JSONSerialization.data(withJSONObject: payload),
            let json = String(data: data, encoding: .utf8) else {
        return
      }
      json.withCString { callback($0, callbackContext) }
    }
    guard controller.attach() else { return nil }
    return Unmanaged.passRetained(controller).toOpaque()
  }
}

@_cdecl("RadiusNativeTabsUpdate")
public func radiusNativeTabsUpdate(
  _ controllerPointer: UnsafeMutableRawPointer?,
  _ stateJSON: UnsafePointer<CChar>?
) -> Bool {
  guard let controllerPointer, let state = decodeState(stateJSON) else { return false }
  return onMain {
    let controller = Unmanaged<RadiusNativeBrowserShellController>
      .fromOpaque(controllerPointer)
      .takeUnretainedValue()
    controller.update(state: state)
    return true
  }
}

@_cdecl("RadiusNativeTabsDestroy")
public func radiusNativeTabsDestroy(_ controllerPointer: UnsafeMutableRawPointer?) {
  guard let controllerPointer else { return }
  onMain {
    let controller = Unmanaged<RadiusNativeBrowserShellController>
      .fromOpaque(controllerPointer)
      .takeRetainedValue()
    controller.detach()
  }
}

@_cdecl("RadiusNativeTabsFocusAddress")
public func radiusNativeTabsFocusAddress(
  _ controllerPointer: UnsafeMutableRawPointer?
) -> Bool {
  guard let controllerPointer else { return false }
  return onMain {
    let controller = Unmanaged<RadiusNativeBrowserShellController>
      .fromOpaque(controllerPointer)
      .takeUnretainedValue()
    return controller.focusAddress()
  }
}
