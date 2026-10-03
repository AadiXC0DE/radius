import CElectronNativeBrowser
import Foundation

public enum NativeBrowserGroupColor: UInt32, CaseIterable, Sendable {
  case grey, blue, red, yellow, green, pink, purple, cyan, orange
}

public struct NativeBrowserGroupProperties: Equatable, Sendable {
  public var title: String?
  public var color: NativeBrowserGroupColor?
  public var collapsed: Bool?
  public init(title: String? = nil, color: NativeBrowserGroupColor? = nil, collapsed: Bool? = nil) {
    self.title = title; self.color = color; self.collapsed = collapsed
  }
  var fields: UInt32 {
    (title == nil ? 0 : UInt32(ELECTRON_NATIVE_GROUP_TITLE)) |
    (color == nil ? 0 : UInt32(ELECTRON_NATIVE_GROUP_COLOR)) |
    (collapsed == nil ? 0 : UInt32(ELECTRON_NATIVE_GROUP_COLLAPSED))
  }
  func validatedTitle(allowEmptyPatch: Bool = false) throws -> [UInt8] {
    guard allowEmptyPatch || fields != 0 else {
      throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
    }
    guard (title?.utf8.count ?? 0) <= Int(ELECTRON_NATIVE_BROWSER_MAX_GROUP_TITLE_BYTES),
          title?.utf8.contains(0) != true else {
      throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
    }
    return Array((title ?? "").utf8)
  }
}

public struct NativeBrowserGroupUpdate: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let group: Int32
  let properties: NativeBrowserGroupProperties
  let title: [UInt8]

  func withCommand<T>(_ body: (UnsafePointer<ElectronNativeBrowserGroupPropertiesV1>) throws -> T) rethrows -> T {
    try title.withUnsafeBufferPointer { bytes in
      var value = ElectronNativeBrowserGroupPropertiesV1(command_id:commandID,
        expected_model_revision:modelRevision,expected_layout_revision:layoutRevision,
        native_group_id:group,fields:properties.fields,color:properties.color?.rawValue ?? 0,
        collapsed:properties.collapsed == true ? 1 : 0,
        title:bytes.baseAddress.map {UnsafeRawPointer($0).assumingMemoryBound(to:CChar.self)},
        title_length:UInt64(bytes.count))
      return try withUnsafePointer(to:&value,body)
    }
  }
}
