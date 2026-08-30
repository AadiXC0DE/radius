import AppKit
import Motion
import QuartzCore

@MainActor
final class RadiusFrameSpring {
  private weak var view: NSView?
  private let animation: SpringAnimation<CGRect>

  init(view: NSView, configuration: RadiusNativeMotionConfiguration) {
    self.view = view
    animation = SpringAnimation(initialValue: view.frame, environment: view)
    animation.configure(
      response: configuration.springResponse,
      dampingRatio: configuration.springDampingRatio
    )
    animation.resolvingEpsilon = 0.1
    animation.onValueChanged(disableActions: true) { [weak view] frame in
      view?.frame = frame
    }
  }

  func retarget(
    to frame: CGRect,
    velocity: CGRect = .zero,
    configuration: RadiusNativeMotionConfiguration
  ) {
    guard let view else { return }
    animation.configure(
      response: configuration.springResponse,
      dampingRatio: configuration.springDampingRatio
    )
    if configuration.reducedMotion || view.window == nil {
      animation.stop()
      animation.updateValue(to: frame)
      view.frame = frame
      return
    }
    if !animation.enabled {
      animation.updateValue(to: view.frame)
      animation.velocity = velocity
    }
    animation.toValue = frame
    animation.start()
  }

  func stop(at frame: CGRect? = nil) {
    animation.stop()
    if let frame {
      animation.updateValue(to: frame)
      view?.frame = frame
    }
  }
}

@MainActor
final class RadiusScalarSpring {
  private let animation: SpringAnimation<CGFloat>

  init(
    initialValue: CGFloat,
    environment: AnimationEnvironment,
    configuration: RadiusNativeMotionConfiguration,
    onValueChanged: @escaping (CGFloat) -> Void
  ) {
    animation = SpringAnimation(initialValue: initialValue, environment: environment)
    animation.configure(
      response: configuration.springResponse,
      dampingRatio: configuration.springDampingRatio
    )
    animation.resolvingEpsilon = 0.001
    animation.onValueChanged(disableActions: true, onValueChanged)
  }

  func retarget(
    currentValue: CGFloat,
    to value: CGFloat,
    velocity: CGFloat = 0,
    configuration: RadiusNativeMotionConfiguration
  ) {
    animation.configure(
      response: configuration.springResponse,
      dampingRatio: configuration.springDampingRatio
    )
    if configuration.reducedMotion {
      animation.stop()
      animation.updateValue(to: value, postValueChanged: true)
      return
    }
    if !animation.enabled {
      animation.updateValue(to: currentValue)
      animation.velocity = velocity
    }
    animation.toValue = value
    animation.start()
  }

  func stop() {
    animation.stop()
  }
}

@MainActor
final class RadiusTabMotionCoordinator {
  private var frameSprings: [String: RadiusFrameSpring] = [:]
  private var opacitySprings: [String: RadiusScalarSpring] = [:]

  func setFrame(
    _ frame: CGRect,
    for view: NSView,
    key: String,
    animated: Bool,
    configuration: RadiusNativeMotionConfiguration,
    initialFrame: CGRect? = nil,
    velocity: CGRect = .zero
  ) {
    if let initialFrame, frameSprings[key] == nil {
      view.frame = initialFrame
    }
    guard animated && !configuration.reducedMotion && view.window != nil else {
      frameSprings[key]?.stop(at: frame)
      view.frame = frame
      return
    }
    let spring = frameSprings[key] ?? RadiusFrameSpring(view: view, configuration: configuration)
    frameSprings[key] = spring
    spring.retarget(to: frame, velocity: velocity, configuration: configuration)
  }

  func setOpacity(
    _ opacity: CGFloat,
    for view: NSView,
    key: String,
    animated: Bool,
    configuration: RadiusNativeMotionConfiguration
  ) {
    view.wantsLayer = true
    guard animated && !configuration.reducedMotion && view.window != nil else {
      opacitySprings[key]?.stop()
      view.alphaValue = opacity
      return
    }
    let spring = opacitySprings[key] ?? RadiusScalarSpring(
      initialValue: view.alphaValue,
      environment: view,
      configuration: configuration
    ) { [weak view] value in
      view?.alphaValue = value
    }
    opacitySprings[key] = spring
    spring.retarget(
      currentValue: view.alphaValue,
      to: opacity,
      configuration: configuration
    )
  }

  func remove(key: String) {
    frameSprings.removeValue(forKey: key)?.stop()
    opacitySprings.removeValue(forKey: key)?.stop()
  }

  func stopFrame(key: String, at frame: CGRect? = nil) {
    frameSprings[key]?.stop(at: frame)
  }

  func removeAll() {
    for spring in frameSprings.values { spring.stop() }
    for spring in opacitySprings.values { spring.stop() }
    frameSprings.removeAll()
    opacitySprings.removeAll()
  }
}
