import AppKit

/// Optical corrections within the shared 20-point icon canvas. The 24-point
/// tile stays fixed while AppKit renders each vector at its natural proportions.
struct RadiusNativeActionIconOptics: Equatable {
  var scale: CGFloat = 1
  var offset = CGPoint.zero

  static func forSymbol(_ symbol: String) -> Self {
    switch symbol {
    case "rectangle.lefthalf.filled", "rectangle.righthalf.filled", "rectangle.bottomhalf.filled":
      return .init(scale: 0.9)
    case "rectangle.and.text.magnifyingglass":
      return .init(scale: 0.95, offset: CGPoint(x: 0.5, y: 0))
    case "circle.lefthalf.filled", "person.crop.circle":
      return .init(scale: 0.97)
    case "chevron.left":
      return .init(scale: 0.96, offset: CGPoint(x: 0.5, y: 0))
    case "chevron.right":
      return .init(scale: 0.96, offset: CGPoint(x: -0.5, y: 0))
    case "clock.arrow.circlepath", "bookmark":
      return .init(offset: CGPoint(x: 0.5, y: 0))
    case "square.and.pencil":
      return .init(offset: CGPoint(x: -0.5, y: -0.5))
    case "doc.text.magnifyingglass":
      return .init(offset: CGPoint(x: -0.5, y: 0))
    default:
      return .init()
    }
  }
  func frame(in canvas: CGRect) -> CGRect {
    CGRect(x: canvas.midX - canvas.width * scale / 2 + offset.x,
      y: canvas.midY - canvas.height * scale / 2 + offset.y,
      width: canvas.width * scale, height: canvas.height * scale)
  }
}
