import AppKit
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeChooserDialogTests: XCTestCase {
  func testRequestDecodingPreservesBoundedDeviceAndCertificateIdentity() throws {
    let deviceRequest = try JSONDecoder().decode(
      RadiusNativeChooserDialogRequest.self,
      from: Data(#"""
      {
        "kind":"usb-device",
        "origin":"https://devices.example.test/path",
        "devices":[{
          "deviceId":"usb-1",
          "name":"Radius Device",
          "vendorId":42,
          "productId":7,
          "serialNumber":"serial-1"
        }]
      }
      """#.utf8)
    )
    XCTAssertEqual(deviceRequest.kind, .usbDevice)
    XCTAssertEqual(deviceRequest.devices.first?.deviceId, "usb-1")
    XCTAssertEqual(deviceRequest.devices.first?.vendorId, 42)
    XCTAssertEqual(deviceRequest.certificates, [])

    let certificateRequest = try JSONDecoder().decode(
      RadiusNativeChooserDialogRequest.self,
      from: Data(#"""
      {
        "kind":"client-certificate",
        "origin":"https://secure.example.test",
        "host":"secure.example.test",
        "port":443,
        "certificates":[{
          "certIndex":3,
          "subject":"Radius User",
          "issuer":"Radius CA",
          "validNotBefore":"2026-01-01",
          "validNotAfter":"2027-01-01",
          "serialNumber":"42",
          "fingerprintSha256":"abc"
        }]
      }
      """#.utf8)
    )
    XCTAssertEqual(certificateRequest.kind, .clientCertificate)
    XCTAssertEqual(certificateRequest.certificates.first?.certIndex, 3)
    XCTAssertEqual(certificateRequest.host, "secure.example.test")
    XCTAssertEqual(certificateRequest.port, 443)
  }

  func testPresentationMatchesLegacyChooserGeometryAndCopy() throws {
    XCTAssertEqual(
      RadiusNativeChooserDialogPresentation.cardFrame(
        in: CGRect(x: 0, y: 0, width: 900, height: 700)
      ),
      CGRect(x: 280, y: 207, width: 340, height: 286)
    )
    XCTAssertNil(RadiusNativeChooserDialogPresentation.cardFrame(
      in: CGRect(x: 0, y: 0, width: 380, height: 320)
    ))
    XCTAssertEqual(
      RadiusNativeChooserDialogPresentation.title(
        kind: .bluetoothDevice,
        origin: "https://devices.example.test/path"
      ),
      "devices.example.test wants to pair"
    )
    XCTAssertEqual(
      RadiusNativeChooserDialogPresentation.primaryTitle(kind: .clientCertificate),
      "Select"
    )
  }

  @MainActor
  func testSessionPreservesSelectionAcrossUpdatesAndResolvesExactlyOnce() throws {
    let initial = try decodeRequest(devices: [
      ("first", "First"),
      ("second", "Second"),
    ])
    let updated = try decodeRequest(devices: [
      ("second", "Second Updated"),
      ("third", "Third"),
    ])
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let root = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView = root
    var responses: [RadiusNativeChooserDialogResponse] = []
    let session = RadiusNativeChooserDialogSession(
      promptId: "chooser-1",
      request: initial,
      rootView: root,
      overlayFrame: root.bounds,
      onResolve: { responses.append($0) }
    )

    XCTAssertTrue(session.present())
    XCTAssertTrue(session.isVisible)
    XCTAssertEqual(session.debugItemCount, 2)
    XCTAssertTrue(session.debugCardIsFlipped)
    XCTAssertFalse(session.debugPrimaryEnabled)
    session.debugSelect(row: 1)
    XCTAssertTrue(session.debugPrimaryEnabled)
    XCTAssertTrue(session.update(updated))
    XCTAssertEqual(session.debugSelectedRow, 0)
    XCTAssertTrue(session.debugPrimaryEnabled)
    session.debugCommitSelection()
    session.debugCommitSelection()
    XCTAssertFalse(session.isVisible)
    XCTAssertEqual(responses, [.selectDevice(deviceId: "second")])
  }

  @MainActor
  func testResizeBelowMinimumCancelsInsteadOfLeavingAnInvisibleInputBlocker() throws {
    let request = try decodeRequest(devices: [("first", "First")])
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let root = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView = root
    var responses: [RadiusNativeChooserDialogResponse] = []
    let session = RadiusNativeChooserDialogSession(
      promptId: "chooser-small",
      request: request,
      rootView: root,
      overlayFrame: root.bounds,
      onResolve: { responses.append($0) }
    )

    XCTAssertTrue(session.present())
    XCTAssertFalse(session.updateOverlayFrame(
      CGRect(x: 0, y: 0, width: 380, height: 320)
    ))
    XCTAssertFalse(session.isVisible)
    XCTAssertEqual(responses, [.cancel])
  }

  private func decodeRequest(
    devices: [(String, String)]
  ) throws -> RadiusNativeChooserDialogRequest {
    let encodedDevices = devices.map { id, name in
      "{\"deviceId\":\"\(id)\",\"name\":\"\(name)\"}"
    }.joined(separator: ",")
    return try JSONDecoder().decode(
      RadiusNativeChooserDialogRequest.self,
      from: Data("""
      {
        "kind":"usb-device",
        "origin":"https://devices.example.test",
        "devices":[\(encodedDevices)]
      }
      """.utf8)
    )
  }
}
