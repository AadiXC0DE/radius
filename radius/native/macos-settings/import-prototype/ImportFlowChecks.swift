import Foundation
import AppKit

@MainActor
enum ImportFlowChecks {
    static func run() async {
        let model = ImportFlowManager()
        model.advance()
        precondition(model.stage == .review, "The default wizard must go straight from browser to review")
        model.customize(.categories)
        model.advance()
        precondition(model.stage == .review && !model.isCustomizing, "Optional changes return directly to review")
        model.chooseSource(.safari); model.stage = .sources; model.advance()
        precondition(model.stage == .safariExport)
        model.useSampleFile(); model.advance()
        precondition(model.stage == .review, "Safari rejoins the short wizard after file handoff")
        model.loadScenario(.arc, stage: .profiles)
        precondition(model.chosenProfiles.count == 2)
        precondition(Set(model.chosenProfiles.map { model.destinations[$0.id]!.profile }) == ["Personal from Arc", "Work from Arc"])
        precondition(model.chosenProfiles.allSatisfy { model.destinations[$0.id]!.newProfile })
        let arcSpaces = model.chosenProfiles.flatMap(\.spaces)
        precondition(arcSpaces.allSatisfy { $0.appearance.icon != nil && $0.appearance.colorRGB != nil })
        let appearancePlan = model.makePlan().filter { $0.category == .tabs }
        for work in appearancePlan {
            for id in work.spaceMappings.keys {
                precondition(work.spaceAppearances[id] == arcSpaces.first { $0.id == id }!.appearance)
                precondition(work.spaceContents[id] == arcSpaces.first { $0.id == id }!.contents)
            }
        }
        let space = arcSpaces[0]
        let owner = model.chosenProfiles.first { $0.spaces.contains(space) }!
        model.setSpace(owner.id, spaceID: space.id, name: "Renamed destination")
        let renamed = model.makePlan().first { $0.category == .tabs && $0.profileID == owner.id }!
        precondition(renamed.spaceMappings[space.id] == "Renamed destination")
        precondition(renamed.spaceAppearances[space.id] == space.appearance)
        precondition(renamed.spaceContents[space.id] == space.contents)
        model.selectedProfiles = []
        precondition(!model.canContinue && model.makePlan().isEmpty)
        model.discover(); model.categories = [.tabs]; model.selectedSpaces = []
        precondition(model.makePlan().isEmpty)
        model.discover()
        model.includeOpenTabs = false
        precondition(model.makePlan().allSatisfy { !$0.includesOpenTabs })
        let pins = model.makePlan().reduce(0) { $0 + $1.count }
        model.includeOpenTabs = true
        precondition(model.makePlan().filter { $0.category == .tabs }.allSatisfy(\.includesOpenTabs))
        precondition(model.makePlan().reduce(0) { $0 + $1.count } > pins)
        model.categories = [.passwords]
        precondition(model.needsAccess)
        model.stage = .categories; model.advance()
        precondition(model.stage == .review)
        let first = model.chosenProfiles[0]
        model.createProfile("Research", for: first.id)
        precondition(model.makePlan().contains { $0.destination == "Research" })
        model.start(allowAccess: false)
        await wait(model)
        precondition(model.currentRun!.items.allSatisfy { $0.status == .blocked })
        let ids = model.currentRun!.items.map(\.id)
        model.retry(ids[0]); await wait(model)
        precondition(model.currentRun!.items.first { $0.id == ids[0] }!.status == .imported)
        precondition(model.currentRun!.items.first { $0.id == ids[1] }!.status == .blocked)
        model.retry(); await wait(model)
        precondition(model.currentRun!.items.allSatisfy { $0.status == .imported })
        precondition(model.currentRun!.items.map(\.id) == ids && model.runs.count == 1)

        for source in ImportSource.allCases {
            model.chooseSource(source)
            precondition(!model.makePlan().isEmpty, "Missing plan for \(source)")
            precondition(model.makePlan().allSatisfy { source.categories.contains($0.category) })
            if source.hasBrowserPreview {
                precondition(!model.browserPreviewItems.isEmpty, "Missing browser preview for \(source)")
                precondition(model.browserPreviewItems.allSatisfy { item in
                    item.source == source && item.importedCategories.allSatisfy(source.categories.contains)
                })
                if source == .safari {
                    precondition(model.browserPreviewItems.allSatisfy {
                        !$0.hasImportedTabs && $0.contents.previewItems.isEmpty && $0.contents.openTabItems.isEmpty
                    }, "Safari's export must not promise imported tabs")
                }
            } else { precondition(model.browserPreviewItems.isEmpty) }
        }
        model.chooseSource(.chrome)
        let chromeProfile = model.browserPreviewCandidates[0]
        model.setPreviewSpaceSelected(chromeProfile, selected: false)
        precondition(!model.makePlan().contains { $0.profileID == chromeProfile.profileID }, "Chrome's single profile checkbox must exclude tabs and saved data together")
        precondition(!model.includedBrowserPreviewItems.contains { $0.profileID == chromeProfile.profileID })
        precondition(model.browserPreviewCandidates.contains { $0.id == chromeProfile.id })
        model.setPreviewSpaceSelected(chromeProfile, selected: true)
        precondition(model.makePlan().contains { $0.profileID == chromeProfile.profileID && $0.category == .tabs })
        precondition(model.makePlan().contains { $0.profileID == chromeProfile.profileID && $0.category == .passwords })
        model.chooseSource(.chrome); model.categories = [.passwords]
        precondition(model.browserPreviewItems.allSatisfy {
            !$0.hasImportedTabs && $0.importedCategories == [.passwords] && $0.contents.previewItems.isEmpty
        })
        model.chooseSource(.chrome); model.chooseSource(.arc, multiple: true)
        precondition(Set(model.browserPreviewItems.map(\.source)) == [.chrome, .arc])
        precondition(Set(model.browserPreviewItems.map(\.id)).count == model.browserPreviewItems.count)
        model.chooseSource(.arc)
        let candidates = model.browserPreviewCandidates
        let unchecked = candidates[0]
        model.selectedSpaces.remove(unchecked.id)
        precondition(model.browserPreviewCandidates.map(\.id) == candidates.map(\.id), "Unchecked spaces must remain reachable")
        precondition(!model.makePlan().contains { $0.spaceMappings[unchecked.id] != nil })
        precondition(!model.includedBrowserPreviewItems.contains { $0.id == unchecked.id }, "Unchecked spaces must leave the browser and its switcher")
        model.selectedProfiles.remove(unchecked.profileID)
        precondition(!model.makePlan().contains { $0.profileID == unchecked.profileID })
        precondition(model.browserPreviewCandidates.contains { $0.id == unchecked.id })
        model.selectedProfiles.insert(unchecked.profileID); model.selectedSpaces.insert(unchecked.id)
        precondition(model.makePlan().contains { $0.spaceMappings[unchecked.id] != nil })
        let profileSpaces = candidates.filter { $0.profileID == unchecked.profileID }
        for item in profileSpaces { model.setPreviewSpaceSelected(item, selected: false) }
        precondition(!model.makePlan().contains { $0.profileID == unchecked.profileID }, "Unchecking every Arc space excludes its implied profile data")
        model.setPreviewSpaceSelected(unchecked, selected: true)
        precondition(model.makePlan().contains { $0.profileID == unchecked.profileID && $0.category == .passwords })
        precondition(model.makePlan().contains { $0.spaceMappings[unchecked.id] != nil })
        precondition(model.makePlan().filter { $0.profileID == unchecked.profileID && $0.category == .tabs }.allSatisfy { $0.spaceMappings.count == 1 })
        for item in profileSpaces { model.setPreviewSpaceSelected(item, selected: true) }

        for item in candidates { model.setPreviewSpaceSelected(item, selected: false) }
        precondition(model.includedBrowserPreviewItems.isEmpty, "No selected spaces must produce an empty browser preview")
        precondition(model.browserPreviewCandidates.count == candidates.count, "Unchecked cards must remain available")
        for item in candidates { model.setPreviewSpaceSelected(item, selected: true) }

        let authCategories: Set<ImportCategory> = [.passwords, .cookies]
        model.setReviewCategories(authCategories, profileID: unchecked.profileID, selected: false)
        precondition(!model.reviewCategoriesSelected(authCategories, profileID: unchecked.profileID))
        precondition(!model.makePlan().contains { $0.profileID == unchecked.profileID && authCategories.contains($0.category) })
        precondition(model.makePlan().contains { $0.profileID != unchecked.profileID && $0.category == .passwords }, "Review choices must not change other source profiles")
        model.setReviewCategories(authCategories, profileID: unchecked.profileID, selected: true)
        precondition(model.reviewCategoriesSelected(authCategories, profileID: unchecked.profileID))
        precondition(model.makePlan().filter { $0.profileID == unchecked.profileID && authCategories.contains($0.category) }.count == 2)

        // Exercise AppKit scroll delivery without posting events to the user's desktop.
        let swipeView = RadiusImportSidebarView()
        swipeView.frame = CGRect(x: 0, y: 0, width: 220, height: 400)
        let preview = model.browserPreviewCandidates
        var swipedTo: String?
        swipeView.configure(name: preview[0].name, appearance: preview[0].appearance,
            contents: preview[0].contents, openTabs: true, dark: false,
            spaces: preview.map { .init(id: $0.id, name: $0.name, appearance: $0.appearance) },
            selectedSpaceID: preview[0].id, onSelectSpace: { swipedTo = $0 })
        let navigation = swipeView.subviews.compactMap { $0 as? RadiusNativeNavigationControlsView }.first!
        navigation.layoutSubtreeIfNeeded()
        precondition(!navigation.debugBackEnabled && !navigation.debugForwardEnabled, "Imported tabs do not invent navigation history")
        precondition(navigation.debugVisiblePageActionFrames.count == 3)
        precondition(navigation.debugVisiblePageActionFrames.last!.maxX == navigation.bounds.maxX, "Native navigation must align with the address field")
        precondition(navigation.debugVisiblePageActionFrames.allSatisfy { $0.height == RadiusNativeNavigationChromeGeometry.buttonSize })
        func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
        func previewButton(_ label: String) -> RadiusImportPreviewControl {
            descendants(swipeView).compactMap { $0 as? RadiusImportPreviewControl }.first { $0.accessibilityLabel() == label }!
        }
        previewButton("Travel tab group").actionHandler?()
        descendants(swipeView).compactMap { $0 as? RadiusImportPreviewControl }.first {
            $0.accessibilityIdentifier() == "import-preview.tab.group/0/1"
        }!.actionHandler?()
        previewButton("Travel tab group").actionHandler?()
        precondition(descendants(swipeView).filter { $0 is RadiusNativeTabSelectionSurface }.count == 1,
            "Selecting a grouped tab must paint exactly one selected row, even when collapsed")
        precondition(descendants(swipeView).compactMap { $0 as? RadiusImportPreviewControl }.filter {
            $0.accessibilityLabel() == "Calendar"
        }.count == 2, "Calendar may have a pinned copy and one grouped copy, never a copy in every group")
        previewButton("Everyday tab group").actionHandler?()
        descendants(swipeView).compactMap { $0 as? RadiusImportPreviewControl }.first {
            $0.accessibilityIdentifier() == "import-preview.tab.group/1/0"
        }!.actionHandler?()
        precondition(descendants(swipeView).filter { $0 is RadiusNativeTabSelectionSurface }.count == 1)

        let horizontal = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
            wheel1: 0, wheel2: -80, wheel3: 0)!
        swipeView.subviews.compactMap { $0 as? NSScrollView }.first!.scrollWheel(with: NSEvent(cgEvent: horizontal)!)
        precondition(swipedTo == preview[1].id, "Horizontal scroll must select the adjacent source space")
        swipedTo = nil
        let vertical = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
            wheel1: -80, wheel2: 0, wheel3: 0)!
        swipeView.scrollWheel(with: NSEvent(cgEvent: vertical)!)
        precondition(swipedTo == nil, "Vertical scrolling must not change spaces")
        model.chooseSource(.safari); model.useSampleFile()
        precondition(!model.needsAccess && model.fileName == "Safari Export.zip")
        model.chooseFile(URL(fileURLWithPath: "/sample/wrong.txt")); precondition(model.fileError != nil)
        model.useSampleFile(); precondition(model.fileError == nil)
        model.chooseSource(.passwordCSV); precondition(model.categories == [.passwords] && !model.needsAccess)
        model.chooseSource(.contacts); precondition(model.needsAccess && model.categories == [.addresses])
        model.chooseSource(.dia)
        precondition(model.chosenProfiles.flatMap(\.spaces).allSatisfy { $0.appearance.colorRGB != nil && $0.appearance.icon == nil })
        let diaCandidates = model.browserPreviewCandidates
        let diaOwner = diaCandidates[0].profileID
        for item in diaCandidates.filter({ $0.profileID == diaOwner }) {
            model.setPreviewSpaceSelected(item, selected: false)
        }
        precondition(!model.makePlan().contains { $0.profileID == diaOwner }, "Dia spaces must imply their source profile")
        precondition(!model.includedBrowserPreviewItems.contains { $0.profileID == diaOwner })
        model.setPreviewSpaceSelected(diaCandidates[0], selected: true)
        precondition(model.makePlan().contains { $0.profileID == diaOwner && $0.category == .tabs })
        precondition(model.makePlan().contains { $0.profileID == diaOwner && $0.category == .passwords })
        model.chooseSource(.arc); model.chooseSource(.dia, multiple: true)
        precondition(model.sources.count == 2 && Set(model.makePlan().map(\.source)) == [.arc, .dia])
        precondition(Set(model.chosenProfiles.map { model.destinations[$0.id]!.profile }).count == model.chosenProfiles.count, "Never combine source account boundaries just because names match")
        var totalsWork = model.makePlan().filter { $0.category == .bookmarks }
        for index in totalsWork.indices { totalsWork[index].status = .imported }
        let totals = ImportCategoryResult(category: .bookmarks, items: totalsWork)
        precondition(totals.addedCount == totalsWork.reduce(0) { $0 + $1.count })
        precondition(totals.profileCount == Set(totalsWork.map(\.profileID)).count)
        totalsWork[0].status = .failed
        let partialTotals = ImportCategoryResult(category: .bookmarks, items: totalsWork)
        precondition(partialTotals.addedCount == totals.addedCount - totalsWork[0].count)
        precondition(partialTotals.status == "Needs attention")
        model.outcome = .duplicates; model.seedResult(.duplicates)
        precondition(model.currentRun!.items.allSatisfy { $0.status == .duplicate })
        model.outcome = .success; model.start()
        let runID = model.selectedRunID
        model.navigate(.hub)
        try? await Task.sleep(for: .milliseconds(520))
        model.stop()
        let statuses = model.currentRun!.items.map(\.status)
        precondition(statuses.contains(.imported) && statuses.contains(.stopped))
        try? await Task.sleep(for: .milliseconds(600))
        precondition(model.currentRun!.items.map(\.status) == statuses && model.selectedRunID == runID)
        precondition(!model.agentHistory)
        print("PASS: preview checkbox plan updates, horizontal swipe delivery, vertical scroll isolation, all-browser preview coverage, capability-aware saved-data previews, mixed-browser preview attribution, short wizard route, optional customization return, Safari handoff, source plans, automatic account isolation, selection validation, access denial, targeted retry, multi-source attribution, duplicates, background navigation, cancellation, and history opt-in.")
    }
    private static func wait(_ flow: ImportFlowManager) async {
        for _ in 0..<100 where flow.isRunning { try? await Task.sleep(for: .milliseconds(50)) }
        precondition(!flow.isRunning, "Stub execution timed out")
    }
}
