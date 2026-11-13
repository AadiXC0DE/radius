import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct ImportPrototypeView: View {
    @ObservedObject var flow: ImportFlowManager
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var sidebarSearch = ""
    @State private var selectedSidebar = "Import data"
    @State private var multiple = false
    @State private var newProfileFor: String?
    @State private var newProfileName = ""
    @State private var showNewProfile = false
    @State private var confirmStop = false
    @State private var showFilePicker = false
    @State private var showExtensionAccess = false
    @State private var appleConnected = false
    private var showsSidebar: Bool { flow.entryIsSettings && [.hub, .activity, .preferences, .apple].contains(flow.stage) }

    var body: some View {
        HStack(spacing: 0) {
            if showsSidebar { sidebar.frame(width: SettingsTokens.sidebarWidth).background(SettingsMaterial()) }
            VStack(spacing: 0) {
                navigationBar
                ScrollView {
                    VStack(alignment: .leading, spacing: SettingsTokens.stackGap) { page }
                        .frame(maxWidth: (flow.stage == .review && flow.orderedSources.contains(where: \.hasBrowserPreview)) || flow.stage == .safariExport ? 700 : 570)
                        .padding(.horizontal, SettingsTokens.pageInset)
                        .padding(.vertical, 18)
                        .frame(maxWidth: .infinity)
                }.background(Color(nsColor: .controlBackgroundColor))
                footer
            }
        }
        .background(Color(nsColor: .controlBackgroundColor))
        .font(.system(size: 13))
        .buttonStyle(SettingsActionStyle())
        .animation(reduceMotion ? nil : .easeInOut(duration: SettingsStyle.motion), value: showsSidebar)
        .sheet(isPresented: $showNewProfile) { createProfileSheet }
        .sheet(isPresented: $showExtensionAccess) { extensionAccessSheet }
        .alert("Stop remaining import?", isPresented: $confirmStop) {
            Button("Keep Importing", role: .cancel) {}
            Button("Stop Remaining Work", role: .destructive) { flow.stop() }
        } message: { Text("Items already imported will stay. You can retry stopped categories from Import Activity.") }
        .alert("Import prototype", isPresented: Binding(get: { flow.alert != nil }, set: { if !$0 { flow.alert = nil } })) { Button("OK") { flow.alert = nil } } message: { Text(flow.alert ?? "") }
        .fileImporter(isPresented: $showFilePicker, allowedContentTypes: fileTypes, allowsMultipleSelection: false) { result in
            if case .success(let urls) = result, let url = urls.first { flow.chooseFile(url) }
        }
    }

    private var navigationBar: some View {
        HStack(spacing: 6) {
            Button { flow.back() } label: { Image(systemName: "chevron.left") }.buttonStyle(SettingsActionStyle(plain: true)).help("Back")
            Text(showsSidebar ? flow.stage.title : flow.isCustomizing ? "Customize your move" : "Move to Radius").font(.system(size: 13, weight: .medium))
            Spacer()
            if !showsSidebar && !flow.isCustomizing {
                HStack(spacing: 7) {
                    ForEach(0..<3) { index in
                        Capsule().fill(Color.primary.opacity(wizardStep == index ? 0.75 : 0.14)).frame(width: wizardStep == index ? 22 : 8, height: 4)
                    }
                }.accessibilityLabel("Step \(wizardStep + 1) of 3").padding(.trailing, 12)
            }
            Menu {
                Picker("Entry", selection: $flow.entryIsSettings) {
                    Text("Onboarding").tag(false); Text("Settings").tag(true)
                }
                Menu("Load source") { ForEach(ImportSource.allCases) { source in Button(source.title) { flow.loadScenario(source) } } }
                Picker("Stub result", selection: $flow.outcome) { ForEach(StubOutcome.allCases) { result in Text(result.title).tag(result) } }
                Menu("Jump to screen") {
                    ForEach(ImportStage.allCases) { stage in Button(stage.title) { preview(stage) } }
                }
                Divider()
                Button("Show successful result") { flow.seedResult(.success) }
                Button("Show partial result") { flow.seedResult(.partial) }
                Button("Show duplicate result") { flow.seedResult(.duplicates) }
                Button("Show empty result") { flow.seedResult(.empty) }
            } label: { Label("Preview", systemImage: "slider.horizontal.3") }.menuStyle(.borderlessButton).fixedSize().modifier(SettingsMenuHover())
        }.padding(.horizontal, SettingsTokens.pageInset).frame(height: SettingsTokens.chromeHeight)
            .background(.bar)
    }
    private var wizardStep: Int {
        switch flow.stage {
        case .welcome, .sources: 0
        case .review, .file, .safariExport, .profiles, .categories, .spaces, .destination, .extensions: 1
        default: 2
        }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 3) {
            TextField("Search", text: $sidebarSearch).textFieldStyle(.roundedBorder).padding(.bottom, 8)
            ForEach(sidebarItems.filter { sidebarSearch.isEmpty || $0.0.localizedCaseInsensitiveContains(sidebarSearch) }, id: \.0) { item in
                Button { selectedSidebar = item.0; openSidebar(item.2) } label: {
                    HStack(spacing: 7) {
                        SettingsArtwork(name: item.1)
                        Text(item.0).font(.system(size: 13, weight: selectedSidebar == item.0 ? .semibold : .regular))
                        Spacer(minLength: 0)
                    }.padding(.horizontal, 6).frame(height: 29)
                }.buttonStyle(SettingsSidebarButtonStyle(selected: selectedSidebar == item.0))
            }
            Spacer()
            if !flow.runs.isEmpty {
                Button { flow.navigate(.activity) } label: {
                    HStack(spacing: 6) { SettingsArtwork(name: "download"); Text(flow.isRunning ? "Importing…" : "Import activity").font(.system(size: 12)); Spacer(minLength: 0) }
                        .padding(6).background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 6))
                }.buttonStyle(SettingsSidebarButtonStyle())
            }
        }.padding(10)
    }
    private var sidebarItems: [(String, String, ImportStage)] { [
        ("Import data", "download", .hub), ("Spaces", "spaces", .spaces), ("Profiles", "profiles", .destination),
        ("Passwords", "privacy", .file), ("Autofill", "account", .sources), ("Extensions", "extensions", .extensions),
        ("History", "startup", .preferences), ("Import activity", "sync", .activity)
    ] }
    private func openSidebar(_ stage: ImportStage) {
        switch stage {
        case .file: flow.chooseSource(.passwordCSV); flow.navigate(.file)
        case .extensions: flow.chooseSource(.extensions); flow.navigate(.extensions)
        case .spaces: flow.chooseSource(.arc); flow.categories = [.tabs]; flow.navigate(.spaces)
        default: flow.navigate(stage)
        }
    }
    @ViewBuilder private var page: some View {
        switch flow.stage {
        case .welcome: sourcePicker
        case .hub: hub
        case .sources: sourcePicker
        case .profiles: profilePicker
        case .categories: categoryPicker
        case .spaces: spacePicker
        case .destination: destinationPicker
        case .review: review
        case .access: access
        case .safariExport, .file: filePage
        case .extensions: extensionPicker
        case .progress, .results: resultPage
        case .cleanup: cleanup
        case .activity: activity
        case .preferences: preferences
        case .apple: apple
        case .unavailable: unavailable
        }
    }
    private var hub: some View {
        VStack(spacing: 18) {
            SettingsHeading(title: "Import data", subtitle: "Bring more of your browser into Radius, whenever you need it.")
            SettingsGroup {
                routeRow("From a browser", "Bring several categories together", "download") { flow.navigate(.sources) }
                SettingsRule()
                routeRow("Spaces and tabs", "Keep folders and pins; open tabs are optional", "spaces") { flow.chooseSource(.arc); flow.categories = [.tabs]; flow.navigate(.spaces) }
                SettingsRule()
                routeRow("Passwords", "Browser data or a CSV from Firefox, Zen, or a password manager", "privacy") { flow.chooseSource(.passwordCSV); flow.navigate(.sources) }
                SettingsRule()
                routeRow("Bookmarks and history", "HTML, JSON, or CSV export", "bookmark") { flow.chooseSource(.bookmarkHTML); flow.navigate(.sources) }
                SettingsRule()
                routeRow("Cards and addresses", "Browser, Safari export, or Your Card in Contacts", "account") { flow.chooseSource(.contacts); flow.navigate(.sources) }
                SettingsRule()
                routeRow("Extensions", "Reinstall supported copies from the store", "extensions") { flow.chooseSource(.extensions); flow.navigate(.extensions) }
            }
            if !flow.runs.isEmpty { activityRows }
        }
    }
    private var sourcePicker: some View {
        VStack(alignment: .center, spacing: 24) {
            Spacer().frame(height: 24)
            SettingsHeading(title: "Bring your browser with you.", subtitle: "")
            browserGrid([.arc, .dia, .chrome, .safari])
            Menu("Another browser or an export…") {
                ForEach([ImportSource.brave, .edge, .vivaldi, .chromium, .helium, .comet, .aside]) { source in Button(source.title) { flow.chooseSource(source, multiple: multiple) } }
                Divider()
                Button("Firefox / Zen password export…") { flow.chooseSource(.passwordCSV) }
                ForEach([ImportSource.passwordCSV, .bookmarkHTML, .historyFile, .contacts, .extensions]) { source in Button(source.title) { flow.chooseSource(source) } }
                Divider()
                Toggle("Select several browsers", isOn: $multiple)
            }.fixedSize().modifier(SettingsMenuHover())
            if flow.sources.count > 1 || ![ImportSource.arc, .dia, .chrome, .safari].contains(flow.orderedSources.first ?? .arc) {
                Text("Selected: \(flow.sourceLabel)").font(.system(size: 12)).foregroundStyle(.secondary)
            }
        }
    }
    private func browserGrid(_ sources: [ImportSource]) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 115))], spacing: 10) {
            ForEach(sources) { source in
                Button { flow.chooseSource(source, multiple: multiple) } label: {
                    VStack(spacing: 7) {
                        BrowserArtwork(source: source, size: 36)
                        Text(source.title).font(.system(size: 13, weight: .medium))
                        Text(source == .safari ? "Via Safari export" : source.hasSpaces ? "Spaces, tabs & more" : "Tabs, bookmarks & more").font(.system(size: 10)).foregroundStyle(.secondary)
                    }.frame(maxWidth: .infinity).padding(.vertical, 13)
                        .overlay(alignment: .topTrailing) { if flow.sources.contains(source) { Image(systemName: "checkmark.circle.fill").font(.system(size: 12)).padding(7) } }
                }.buttonStyle(SettingsCardButtonStyle(selected: flow.sources.contains(source))).accessibilityLabel(source.title).accessibilityAddTraits(flow.sources.contains(source) ? .isSelected : [])
            }
        }
    }
    private var profilePicker: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Choose source profiles", subtitle: "Profiles keep accounts and sign-ins separate. Spaces organize tabs inside them.", artwork: "profiles")
            SettingsGroup {
                ForEach(Array(flow.profiles.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { SettingsRule() }
                    SettingsRow(title: "\(p.source.title) / \(p.name)", detail: "\(p.spaces.count) space\(p.spaces.count == 1 ? "" : "s") · separate account boundary") {
                        Toggle("Import \(p.source.title) \(p.name)", isOn: selectionBinding(p.id, \.selectedProfiles)).labelsHidden().toggleStyle(.checkbox)
                    }
                }
            }
        }
    }
    private var categoryPicker: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Bring the parts you need.", subtitle: flow.sourceLabel, artwork: "download")
            if let file = flow.fileName { SettingsNote(text: "\(file) · sample records shown. Password values stay hidden.") }
            SettingsGroup {
                ForEach(Array(flow.availableCategories.enumerated()), id: \.element) { i, category in
                    if i > 0 { SettingsRule() }
                    SettingsRow(title: category.title, detail: category.detail, artwork: category.artwork) {
                        Toggle(category.title, isOn: selectionBinding(category, \.categories)).labelsHidden().toggleStyle(.checkbox)
                    }
                }
            }
            SettingsNote(text: "Existing Radius data stays in place. Exact duplicates are skipped; changed passwords are kept separately for review.")
        }
    }
    private var spacePicker: some View {
        VStack(alignment: .leading, spacing: 16) {
            SettingsHeading(title: "Your spaces, still yours.", subtitle: "Choose the spaces to bring over. Tabs open only when you visit them.", artwork: "spaces")
            ForEach(flow.chosenProfiles) { p in
                Text("\(p.source.title) / \(p.name)").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                SettingsGroup {
                    ForEach(Array(p.spaces.enumerated()), id: \.element.id) { i, space in
                        if i > 0 { SettingsRule() }
                        ImportedSpaceRow(space: space, detail: "\(space.pins) pins · \(space.openTabs) open tabs") {
                            Toggle(space.name, isOn: selectionBinding(space.id, \.selectedSpaces)).labelsHidden().toggleStyle(.checkbox)
                        }
                    }
                }
            }
            SettingsGroup { SettingsRow(title: "Include open tabs", detail: "Add them after your pins and folders.") { Toggle("Include open tabs", isOn: $flow.includeOpenTabs).labelsHidden().toggleStyle(.switch).controlSize(.small) } }
        }
    }
    private var destinationPicker: some View {
        VStack(alignment: .leading, spacing: 16) {
            SettingsHeading(title: "Where should it all go?", subtitle: "Choose a Radius profile for each source. Keep separate accounts apart.", artwork: "profiles")
            ForEach(flow.chosenProfiles) { p in
                SettingsGroup {
                    SettingsRow(title: "\(p.source.title) / \(p.name)", detail: "Destination Radius profile", artwork: "profiles") {
                        Picker("Destination for \(p.source.title) \(p.name)", selection: Binding(get: { flow.destinations[p.id]?.profile ?? "Personal" }, set: { flow.setDestination(p.id, name: $0) })) {
                            ForEach(flow.radiusProfiles, id: \.self) { Text($0).tag($0) }
                        }.labelsHidden().frame(width: 150)
                    }
                    if flow.categories.contains(.tabs) {
                        ForEach(p.spaces.filter { flow.selectedSpaces.contains($0.id) }) { space in
                            SettingsRule()
                            ImportedSpaceRow(space: space, detail: "Keep its look in Radius") {
                                TextField("Space name", text: Binding(get: { flow.destinations[p.id]?.spaces[space.id] ?? space.name }, set: { flow.setSpace(p.id, spaceID: space.id, name: $0) }))
                                    .textFieldStyle(.roundedBorder).frame(width: 150).accessibilityLabel("Destination space for \(space.name)")
                            }
                        }
                    }
                    SettingsRule()
                    SettingsRow(title: "Need a separate profile?") { Button("Create Profile…") { newProfileFor = p.id; newProfileName = p.name; showNewProfile = true } }
                }
            }
            if mergesAccountBoundaries { SettingsNote(text: "Multiple source profiles target the same Radius profile. Their imported website sign-ins will share one account boundary. Choose separate destinations to preserve isolation.", warning: true) }
            SettingsNote(text: "Matching space names reuse that destination. New names create spaces when the import starts.")
        }
    }
    private var mergesAccountBoundaries: Bool {
        guard flow.categories.contains(.cookies) else { return false }
        let values = flow.chosenProfiles.map { flow.destinations[$0.id]?.profile ?? "Personal" }
        return Set(values).count < values.count
    }

    private var review: some View {
        VStack(alignment: .center, spacing: 16) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(flow.orderedSources.contains(where: \.hasBrowserPreview) ? "Coming with you" : "Ready to bring it over.").font(.system(size: 20, weight: .semibold))
                    Text(flow.browserPreviewItems.contains(where: \.hasImportedTabs) ? "Your profiles and tabs, at home in Radius." : "Your selected data will be added to your chosen destination.")
                        .font(.system(size: 12)).foregroundStyle(.secondary)
                }
                Spacer()
            }.padding(.vertical, 4)
            if !flow.browserPreviewCandidates.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    ImportedSpaceBrowserPreview(flow: flow)
                }
            }
            if flow.browserPreviewCandidates.isEmpty {
            SettingsGroup {
                if flow.categories.contains(.tabs) && flow.browserPreviewItems.isEmpty {
                    SettingsRow(title: flow.orderedSources.contains(where: \.hasSpaces) ? "Your spaces stay your spaces" : "Your tabs get a home", detail: organizationSummary, artwork: "spaces") { Image(systemName: "checkmark").foregroundStyle(.secondary) }
                }
                if !savedDataSummary.isEmpty {
                    if flow.categories.contains(.tabs) && flow.browserPreviewItems.isEmpty { SettingsRule() }
                    SettingsRow(title: "Your saved essentials come along", detail: savedDataSummary, artwork: "bookmark") { Image(systemName: "checkmark").foregroundStyle(.secondary) }
                }
                if flow.categories.contains(.cookies) {
                    SettingsRule()
                    SettingsRow(title: mergesAccountBoundaries ? "Use your chosen account destinations" : "Your accounts stay separate", detail: mergesAccountBoundaries ? "Some source accounts share a Radius profile in your custom plan." : "Work and personal website sign-ins stay apart. Some sites may ask you to sign in again.", artwork: "profiles") { Image(systemName: "checkmark").foregroundStyle(.secondary) }
                }
                if flow.categories.contains(.extensions) {
                    SettingsRule()
                    SettingsRow(title: "Your extensions are included", detail: "\(flow.selectedExtensions.count) supported extension\(flow.selectedExtensions.count == 1 ? "" : "s"). Settings and extension sign-ins will need setting up again.", artwork: "extensions") { Button("Review Access…") { showExtensionAccess = true } }
                }
            }
            }
            if flow.browserPreviewCandidates.isEmpty {
            Menu("Customize…") {
                Button("Choose what to bring") { flow.customize(.categories) }
                if flow.orderedSources.contains(where: \.isBrowser) { Button("Choose browser profiles") { flow.customize(.profiles) } }
                if flow.categories.contains(.tabs) { Button("Choose spaces and open tabs") { flow.customize(.spaces) } }
                Button("Change destinations") { flow.customize(.destination) }
                if flow.categories.contains(.extensions) { Button("Choose extensions") { flow.customize(.extensions) } }
            }.fixedSize().modifier(SettingsMenuHover())
            }
            if flow.makePlan().isEmpty { SettingsNote(text: flow.browserPreviewCandidates.isEmpty ? "Nothing is selected. Choose what to bring from Customize to continue." : "Select a space or profile to continue.", warning: true) }
        }
    }
    private var organizationSummary: String {
        let spaces = flow.chosenProfiles.flatMap(\.spaces).filter { flow.selectedSpaces.contains($0.id) }
        if flow.orderedSources.contains(where: \.hasSpaces) {
            return spaces.map(\.name).joined(separator: ", ") + ". Names, pins, and folders are kept" + (flow.includeOpenTabs ? ", along with your open tabs." : ".")
        }
        return "Tabs arrive together in a space named after your browser. They load when you visit them."
    }
    private var savedDataSummary: String {
        ImportCategory.allCases.filter { flow.categories.contains($0) && ![.tabs, .cookies, .extensions].contains($0) }.map(\.title).joined(separator: ", ") + (flow.categories.subtracting([.tabs, .cookies, .extensions]).isEmpty ? "" : ". Existing Radius items are kept.")
    }
    private var access: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: flow.sources == [.contacts] ? "Bring your contact details" : "Unlock your saved details", subtitle: flow.sources == [.contacts] ? "Allow access to Your Card." : "Allow access to bring them with you.", artwork: "privacy")
            HStack {
                Button("Skip") { flow.start(allowAccess: false) }
                Button("Allow") { flow.start() }.buttonStyle(SettingsActionStyle(prominent: true)).keyboardShortcut(.defaultAction)
            }
        }
    }
    private var fileTypes: [UTType] {
        if flow.sources.contains(.safari) { return [.zip] }
        if flow.sources.contains(.bookmarkHTML) { return [.html] }
        if flow.sources.contains(.historyFile) { return [.json, .commaSeparatedText] }
        return [.commaSeparatedText]
    }
    @ViewBuilder private var filePage: some View {
        if flow.stage == .safariExport {
            safariExportPage
        } else {
        VStack(alignment: .leading, spacing: 16) {
            SettingsHeading(title: "Bring an export file.", subtitle: "\(flow.sourceLabel). Choose a file or use the sample fixture.", artwork: "download")
            if flow.sources.contains(.passwordCSV) {
                SettingsNote(text: "Firefox / Zen: about:logins → menu → Export Passwords. Other browsers and password managers also export CSV.")
            }
            SettingsGroup {
                SettingsRow(title: flow.fileName ?? "Choose an export", detail: flow.fileName == nil ? "The picker reads the filename only. Fixture data is used for this prototype." : "Selected · sample contents ready for preview", artwork: "download") {
                    Button("Choose File…") { showFilePicker = true }
                }
                SettingsRule()
                SettingsRow(title: "Use a synthetic export", detail: "No browser data or credentials needed.") { Button("Use Sample") { flow.useSampleFile() } }
            }
            if let error = flow.fileError { SettingsNote(text: error, warning: true) }
            if flow.fileName != nil {
                Button("Preview invalid format") { flow.fileError = "Missing a required password column. Export the original CSV again; no data was imported." }.buttonStyle(SettingsActionStyle(plain: true))
            }
            SettingsNote(text: "Exports may contain unencrypted passwords. Cleanup is offered after a successful import; the stub never moves or deletes files.")
        }
        }
    }
    private var safariExportPage: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("Bring Safari with you.")
                .font(.system(size: 18, weight: .semibold))
            HStack(alignment: .top, spacing: 32) {
                VStack(alignment: .leading, spacing: 28) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("1.").foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 6) {
                            Text("In Safari, open File → Export Browsing Data to File…")
                                .fontWeight(.medium)
                            Text("Choose the data you want to bring.")
                                .font(.system(size: 12)).foregroundStyle(.secondary)
                        }
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("2.").foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Save the ZIP, then bring it here.").fontWeight(.medium)
                            Button(flow.fileName == nil ? "Choose Export…" : "Choose Another Export…") { showFilePicker = true }
                                .buttonStyle(SettingsActionStyle(prominent: true))
                            if let name = flow.fileName {
                                Text(name).font(.system(size: 12)).foregroundStyle(.secondary)
                                    .lineLimit(2).truncationMode(.middle)
                            }
                        }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                SafariExportIllustration().frame(width: 300)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            if let error = flow.fileError { SettingsNote(text: error, warning: true) }
            Text("The export may contain unencrypted passwords. You can remove it after importing.")
                .font(.system(size: 11)).foregroundStyle(.secondary)
        }
        .padding(.top, 12)
    }
    private var extensionPicker: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Bring your useful extras.", subtitle: "Choose available store copies. Extension settings and sign-ins stay in the old browser.", artwork: "extensions")
            SettingsGroup {
                ForEach(["Google Docs Offline", "Save to Pocket"], id: \.self) { name in
                    SettingsRow(title: name, detail: "Chrome Web Store", artwork: "extensions") { Toggle(name, isOn: selectionBinding(name, \.selectedExtensions)).labelsHidden().toggleStyle(.checkbox) }
                    SettingsRule()
                }
                SettingsRow(title: "Local development extension", detail: "No supported store listing", artwork: "extensions") { Text("Unavailable").font(.system(size: 11)).foregroundStyle(.secondary) }
            }
            Button("Review requested site access…") { showExtensionAccess = true }
            SettingsNote(text: "Installation is simulated. The result will distinguish installed, unavailable, and failed extensions.")
        }
    }
    private var extensionAccessSheet: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Extension access", subtitle: "Review the selected store copies before installation.", artwork: "extensions")
            ForEach(flow.selectedExtensions.sorted(), id: \.self) { name in
                SettingsGroup { SettingsRow(title: name, detail: name == "Google Docs Offline" ? "Read and change data on docs.google.com and drive.google.com" : "Read the address and title of the page you save") { EmptyView() } }
            }
            Text("Any required browser approval happens at install time. This stub installs nothing.").font(.system(size: 11)).foregroundStyle(.secondary)
            Button("Done") { showExtensionAccess = false }.keyboardShortcut(.defaultAction)
        }.padding(24).frame(width: 440)
    }
    private var resultPage: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let run = flow.currentRun {
                let retryable = Set(run.items.filter { $0.status.retryable }.map(\.category)).count
                SettingsHeading(title: run.running ? "Bringing your data over…" : retryable > 0 ? "Some parts need another try." : run.items.allSatisfy({ $0.status == .duplicate }) ? "You’re already up to date." : run.items.allSatisfy({ $0.status == .empty }) ? "Nothing to import here." : "Your selected data is here.", subtitle: run.label, artwork: "download")
                if run.running {
                    ProgressView(value: Double(run.items.filter { ![.queued, .importing].contains($0.status) }.count), total: Double(max(1, run.items.count)))
                    Text("Continue browsing; progress stays in Import Activity.").font(.system(size: 11)).foregroundStyle(.secondary)
                }
                SettingsGroup {
                    ForEach(run.categoryResults) { result in
                        SettingsRow(title: result.category.title, detail: result.detail, artwork: result.category.artwork) {
                            if result.pending && run.running { ProgressView().controlSize(.small) }
                            Text(result.status).font(.system(size: 11))
                                .foregroundStyle(result.unfinishedCount > 0 ? Color.orange : Color.secondary)
                                .frame(minWidth: 64, alignment: .trailing)
                        }
                        if result.id != run.categoryResults.last?.id { SettingsRule() }
                    }
                }
                if retryable > 0 && !run.running { Button("Retry \(retryable) unfinished categories") { flow.retry() }.disabled(flow.isRunning) }
                if run.items.contains(where: { $0.status == .blocked }) { SettingsNote(text: "Blocked data was not checked for duplicates. Successful imports are already available.", warning: true) }
            } else {
                SettingsHeading(title: "No import running", subtitle: "Choose a source to build your import plan.")
                Button("Choose Source") { flow.navigate(.sources) }
            }
        }
    }
    private var cleanup: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Your export has done its job.", subtitle: "The export may contain unencrypted passwords. Imported data stays in Radius.", artwork: "privacy")
            SettingsGroup { SettingsRow(title: flow.fileName ?? "Export file", detail: "Used for this import", artwork: "download") { EmptyView() } }
            SettingsNote(text: "Preview only: either choice leaves the actual file untouched.")
            HStack { Button("Keep File") { flow.finishCleanup(moveToTrash: false) }; Button("Simulate Move to Trash") { flow.finishCleanup(moveToTrash: true) }.buttonStyle(SettingsActionStyle(prominent: true)) }
        }
    }
    private var activity: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Import activity", subtitle: "Results stay available while this prototype is open.", artwork: "sync")
            if flow.runs.isEmpty { Text("No imports yet.").foregroundStyle(.secondary); Button("Choose Source") { flow.navigate(.sources) } }
            else { activityRows }
        }
    }
    private var activityRows: some View {
        SettingsGroup {
            ForEach(flow.runs) { run in
                routeRow(run.label, run.running ? "Importing · view category progress" : "\(run.items.filter { $0.status == .imported }.count) categories imported · \(run.items.filter { $0.status.retryable }.count) need attention", "download") { flow.openRun(run.id) }
                if run.id != flow.runs.last?.id { SettingsRule() }
            }
        }
    }
    private var preferences: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Choose how history helps.", subtitle: "Importing history and allowing features to use it are separate choices.", artwork: "startup")
            SettingsGroup {
                SettingsRow(title: "Use imported history in suggestions", detail: "Suggest previously visited pages.") { Toggle("Use history in suggestions", isOn: $flow.suggestions).labelsHidden().toggleStyle(.switch).controlSize(.small) }
                SettingsRule()
                SettingsRow(title: "Allow agents to use browsing history", detail: "Let agents reference visited pages when helping you.") { Toggle("Allow agent history access", isOn: $flow.agentHistory).labelsHidden().toggleStyle(.switch).controlSize(.small) }
            }
        }
    }
    private var apple: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "Keep using Apple Passwords.", subtitle: "A continuing connection is separate from importing a one-time copy.", artwork: "privacy")
            SettingsGroup { SettingsRow(title: appleConnected ? "Connection preview enabled" : "Apple Passwords", detail: "Availability depends on macOS and the supported Apple integration.") { Button(appleConnected ? "Disconnect Preview" : "Simulate Connection") { appleConnected.toggle() } } }
            SettingsNote(text: "This stub does not connect to Apple Passwords or install its integration.")
            Button("Not Now") { flow.navigate(.hub) }
        }
    }
    private var unavailable: some View {
        VStack(spacing: 16) {
            SettingsHeading(title: "We couldn’t read this source.", subtitle: "\(flow.sourceLabel) · choose how to continue.", artwork: "download")
            SettingsGroup {
                routeRow("Allow source-folder access", "Preview a granted folder permission", "privacy") { flow.outcome = .success; flow.navigate(.profiles) }
                SettingsRule()
                routeRow("Use an export instead", "Password CSV, bookmark HTML, or history file", "download") { flow.chooseSource(.passwordCSV); flow.navigate(.file) }
                SettingsRule()
                routeRow("Choose another source", "Keep the current Radius data", "profiles") { flow.navigate(.sources) }
            }
        }
    }
    private var createProfileSheet: some View {
        VStack(alignment: .leading, spacing: 16) {
            SettingsHeading(title: "Create a destination profile", subtitle: "Keep these website accounts separate.", artwork: "profiles")
            TextField("Profile name", text: $newProfileName).textFieldStyle(.roundedBorder).onSubmit(createProfile)
            Text("This is a stub profile. No browser session or data directory is created.").font(.system(size: 11)).foregroundStyle(.secondary)
            HStack { Button("Cancel") { showNewProfile = false }.keyboardShortcut(.cancelAction); Spacer(); Button("Use Profile", action: createProfile).disabled(newProfileName.trimmingCharacters(in: .whitespaces).isEmpty).keyboardShortcut(.defaultAction).buttonStyle(SettingsActionStyle(prominent: true)) }
        }.padding(24).frame(width: 390)
    }
    private func createProfile() { if let id = newProfileFor { flow.createProfile(newProfileName, for: id) }; showNewProfile = false }
    private var footer: some View {
        VStack(spacing: 10) {
            Divider()
            HStack {
                Text("Stub · no browser data is read").font(.system(size: 10)).foregroundStyle(.secondary)
                if flow.stage == .safariExport {
                    Button("Use Sample") { flow.useSampleFile() }
                        .buttonStyle(SettingsActionStyle(plain: true))
                        .help("Preview a synthetic Safari export")
                }
                Spacer()
                if flow.stage == .welcome { Button("Start Fresh") { flow.navigate(.hub) } }
                else if flow.stage == .progress {
                    Button("Stop…") { confirmStop = true }
                    Button("Continue Browsing") { flow.entryIsSettings = true; flow.navigate(.hub) }.buttonStyle(SettingsActionStyle(prominent: true))
                } else if [.hub, .activity, .preferences].contains(flow.stage) {
                    Button("New Import") { flow.navigate(.sources) }.buttonStyle(SettingsActionStyle(prominent: true))
                }
                if ![.hub, .activity, .preferences, .access, .progress, .cleanup, .unavailable].contains(flow.stage) {
                    Button(primaryTitle) { flow.advance() }.buttonStyle(SettingsActionStyle(prominent: true)).disabled(!flow.canContinue).keyboardShortcut(.defaultAction)
                }
            }.padding(.horizontal, SettingsTokens.pageInset).padding(.bottom, 14)
        }.background(Color(nsColor: .controlBackgroundColor))
    }
    private var primaryTitle: String {
        if flow.isCustomizing { return "Save Choices" }
        switch flow.stage {
        case .welcome, .sources: return flow.sources.count == 1 ? "Continue with \(flow.sourceLabel)" : "Continue"
        case .review: return "Bring It Over"
        case .results: return flow.currentRun?.needsCleanup == true ? "Finish Up" : "Start Browsing"
        default: return "Continue"
        }
    }
    private func routeRow(_ title: String, _ detail: String, _ artwork: String, action: @escaping () -> Void) -> some View {
        SettingsRow(title: title, detail: detail, artwork: artwork) { Button(action: action) { Image(systemName: "chevron.right") }.accessibilityLabel(title).buttonStyle(SettingsActionStyle(plain: true)) }
    }
    private func selectionBinding<T: Hashable>(_ value: T, _ key: ReferenceWritableKeyPath<ImportFlowManager, Set<T>>) -> Binding<Bool> {
        Binding(get: { flow[keyPath: key].contains(value) }, set: { selected in if selected { flow[keyPath: key].insert(value) } else { flow[keyPath: key].remove(value) } })
    }
    private func preview(_ stage: ImportStage) {
        if [.results, .cleanup].contains(stage) { flow.seedResult(flow.outcome) }
        if stage == .safariExport { flow.loadScenario(.safari, stage: stage) }
        else if stage == .file { flow.loadScenario(.passwordCSV, stage: stage) }
        else if stage == .extensions { flow.loadScenario(.extensions, stage: stage) }
        else if stage == .progress { flow.start() }
        else { flow.navigate(stage) }
    }
}
