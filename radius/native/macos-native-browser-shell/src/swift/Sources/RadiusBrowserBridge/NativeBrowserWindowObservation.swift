import Foundation

/// One coherent, immutable engine observation. It is presentation input, not a
/// second tab/history model. Committed state is never edited optimistically.
public struct NativeBrowserWindowObservation: Equatable, Sendable {
  public let catalog: NativeBrowserCatalog
  public let activeNavigation: NativeBrowserNavigation?
  public let layout: NativeBrowserLayout
  public var snapshot: NativeBrowserSnapshot { catalog.snapshot }

  init(catalog: NativeBrowserCatalog, activeNavigation: NativeBrowserNavigation?, layout: NativeBrowserLayout) throws {
    guard layout.snapshot == catalog.snapshot,
          layout.tabIDsInOrder == catalog.tabs.map(\.webContentsID) else {
      throw NativeBrowserClientError.observationInvalidated
    }
    if catalog.tabs.isEmpty {
      guard activeNavigation == nil else { throw NativeBrowserClientError.invalidABI }
    } else {
      guard let activeNavigation,
            activeNavigation.webContentsID == catalog.snapshot.activeWebContentsID,
            activeNavigation.snapshot == catalog.snapshot else {
        throw NativeBrowserClientError.observationInvalidated
      }
    }
    self.catalog = catalog
    self.layout = layout
    self.activeNavigation = activeNavigation
  }
}
