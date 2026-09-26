import Foundation

/// The migration boundary is selected once, when a shell is constructed.
/// Native delivery never serializes an intent or falls back to the renderer.
@MainActor
enum RadiusNativeIntentDelivery {
  case legacyJSON(RadiusNativeIntentHandler)
  case native((RadiusNativeShellIntent, RadiusNativeShellIntentEnvelope) -> Void)

  func deliver(_ intent: RadiusNativeShellIntent, envelope: RadiusNativeShellIntentEnvelope) {
    switch self {
    case .legacyJSON(let handler): handler(intent.jsonObject(envelope: envelope))
    case .native(let handler): handler(intent, envelope)
    }
  }
}
