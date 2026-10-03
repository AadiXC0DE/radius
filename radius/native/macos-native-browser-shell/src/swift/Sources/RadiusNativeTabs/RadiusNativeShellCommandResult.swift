import Foundation

struct RadiusNativeShellCommandResult: Codable, Equatable, Sendable {
  let protocolVersion: Int
  let shellId: String
  let commandId: String
  let sourceRevision: Int
  let sourceNativeRevision: Int
  let sourceNativeLayoutRevision: Int
  let status: RadiusNativeCommandStatus
  let acceptedRevision: Int?
  let acceptedLayoutRevision: Int?
  let message: String?

  init(
    protocolVersion: Int = RadiusNativeShellProtocol.version,
    shellId: String,
    commandId: String,
    sourceRevision: Int,
    sourceNativeRevision: Int,
    sourceNativeLayoutRevision: Int,
    status: RadiusNativeCommandStatus,
    acceptedRevision: Int?,
    acceptedLayoutRevision: Int?,
    message: String?
  ) {
    self.protocolVersion = protocolVersion
    self.shellId = shellId
    self.commandId = commandId
    self.sourceRevision = sourceRevision
    self.sourceNativeRevision = sourceNativeRevision
    self.sourceNativeLayoutRevision = sourceNativeLayoutRevision
    self.status = status
    self.acceptedRevision = acceptedRevision
    self.acceptedLayoutRevision = acceptedLayoutRevision
    self.message = message
  }

  private enum CodingKeys: String, CodingKey {
    case protocolVersion
    case shellId
    case commandId
    case sourceRevision
    case sourceNativeRevision
    case sourceNativeLayoutRevision
    case status
    case acceptedRevision
    case acceptedLayoutRevision
    case message
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    protocolVersion = try values.decode(Int.self, forKey: .protocolVersion)
    guard protocolVersion == RadiusNativeShellProtocol.version else {
      throw DecodingError.dataCorruptedError(
        forKey: .protocolVersion,
        in: values,
        debugDescription:
          "Unsupported native shell protocol version \(protocolVersion); expected \(RadiusNativeShellProtocol.version)"
      )
    }
    shellId = try values.decode(String.self, forKey: .shellId)
    commandId = try values.decode(String.self, forKey: .commandId)
    sourceRevision = try values.decode(Int.self, forKey: .sourceRevision)
    sourceNativeRevision = try values.decode(Int.self, forKey: .sourceNativeRevision)
    sourceNativeLayoutRevision = try values.decode(Int.self, forKey: .sourceNativeLayoutRevision)
    status = try values.decode(RadiusNativeCommandStatus.self, forKey: .status)
    acceptedRevision = try values.decodeIfPresent(Int.self, forKey: .acceptedRevision)
    acceptedLayoutRevision = try values.decodeIfPresent(Int.self, forKey: .acceptedLayoutRevision)
    message = try values.decodeIfPresent(String.self, forKey: .message)
  }

  func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    try values.encode(protocolVersion, forKey: .protocolVersion)
    try values.encode(shellId, forKey: .shellId)
    try values.encode(commandId, forKey: .commandId)
    try values.encode(sourceRevision, forKey: .sourceRevision)
    try values.encode(sourceNativeRevision, forKey: .sourceNativeRevision)
    try values.encode(sourceNativeLayoutRevision, forKey: .sourceNativeLayoutRevision)
    try values.encode(status, forKey: .status)
    if let acceptedRevision {
      try values.encode(acceptedRevision, forKey: .acceptedRevision)
    } else {
      try values.encodeNil(forKey: .acceptedRevision)
    }
    if let acceptedLayoutRevision {
      try values.encode(acceptedLayoutRevision, forKey: .acceptedLayoutRevision)
    } else {
      try values.encodeNil(forKey: .acceptedLayoutRevision)
    }
    if let message {
      try values.encode(message, forKey: .message)
    } else {
      try values.encodeNil(forKey: .message)
    }
  }
}
