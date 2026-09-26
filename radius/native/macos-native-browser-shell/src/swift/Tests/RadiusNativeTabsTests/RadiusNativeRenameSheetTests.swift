import Testing

@testable import RadiusNativeTabs

@Suite("Native rename sheet")
struct RadiusNativeRenameSheetTests {
  @Test("tab and group targets define exact native copy and accessibility identities")
  func presentationMetadata() {
    let tab = RadiusNativeRenameTarget.tab(tabId: 7, currentValue: "Current Tab")
    let group = RadiusNativeRenameTarget.group(groupId: "group-9", currentValue: "Research")

    #expect(tab.messageText == "Rename Tab")
    #expect(tab.informativeText == "Enter a name for this tab.")
    #expect(tab.currentValue == "Current Tab")
    #expect(tab.accessibilityNamespace == "radius.rename-tab")
    #expect(group.messageText == "Rename Tab Group")
    #expect(group.informativeText == "Enter a name for this tab group.")
    #expect(group.currentValue == "Research")
    #expect(group.accessibilityNamespace == "radius.rename-group")
  }

  @Test("submitted names are trimmed and preserve typed command identity")
  func commandIntent() throws {
    let tabIntent = try #require(
      RadiusNativeRenameTarget.tab(tabId: 7, currentValue: "Old")
        .intent(submittedValue: "  New Tab  ")
    )
    let groupIntent = try #require(
      RadiusNativeRenameTarget.group(groupId: "group-9", currentValue: "Old")
        .intent(submittedValue: "  New Group  ")
    )
    let envelope = RadiusNativeShellIntentEnvelope(
      commandId: "rename",
      sourceRevision: 5,
      sourceNativeRevision: 6,
      sourceNativeLayoutRevision: 7,
      shellId: "shell"
    )

    let tabPayload = tabIntent.jsonObject(envelope: envelope)
    let groupPayload = groupIntent.jsonObject(envelope: envelope)
    #expect(tabPayload["action"] as? String == "tab-command")
    #expect(tabPayload["command"] as? String == "rename-tab")
    #expect(tabPayload["tabId"] as? Int == 7)
    #expect(tabPayload["value"] as? String == "New Tab")
    #expect(groupPayload["action"] as? String == "group-command")
    #expect(groupPayload["command"] as? String == "rename-group")
    #expect(groupPayload["groupId"] as? String == "group-9")
    #expect(groupPayload["value"] as? String == "New Group")
  }

  @Test("blank submitted names are rejected")
  func blankNames() {
    #expect(
      RadiusNativeRenameTarget.tab(tabId: 7, currentValue: "Old")
        .intent(submittedValue: " \n\t ") == nil
    )
  }
}
