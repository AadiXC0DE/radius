import Foundation
import Combine

enum ImportSource: String, CaseIterable, Identifiable, Codable {
    case arc, dia, chrome, brave, edge, vivaldi, chromium, helium, comet, aside
    case safari, passwordCSV, bookmarkHTML, historyFile, contacts, extensions
    var id: String { rawValue }
    var title: String {
        switch self {
        case .passwordCSV: "Password CSV"
        case .bookmarkHTML: "Bookmark HTML"
        case .historyFile: "History JSON / CSV"
        case .contacts: "Your Card in Contacts"
        case .extensions: "Extensions"
        default: rawValue.prefix(1).uppercased() + rawValue.dropFirst()
        }
    }
    var isBrowser: Bool { Self.browsers.contains(self) }
    // Safari is a browser review reached through an export, not a direct reader.
    var hasBrowserPreview: Bool { isBrowser || self == .safari }
    var isFile: Bool { [.passwordCSV, .bookmarkHTML, .historyFile].contains(self) }
    var hasSpaces: Bool { self == .arc || self == .dia }
    static let browsers: [Self] = [.arc, .dia, .chrome, .brave, .edge, .vivaldi, .chromium, .helium, .comet, .aside]
    var categories: [ImportCategory] {
        switch self {
        case .safari: [.bookmarks, .history, .passwords, .cards]
        case .passwordCSV: [.passwords]
        case .bookmarkHTML: [.bookmarks]
        case .historyFile: [.history]
        case .contacts: [.addresses]
        case .extensions: [.extensions]
        default: ImportCategory.allCases
        }
    }
    var artwork: String {
        switch self {
        case .passwordCSV: "privacy"
        case .bookmarkHTML: "bookmark"
        case .historyFile: "startup"
        case .contacts: "account"
        case .extensions: "extensions"
        default: "download"
        }
    }
}

enum ImportCategory: String, CaseIterable, Identifiable, Codable {
    case tabs, bookmarks, history, passwords, cookies, cards, addresses, extensions
    var id: String { rawValue }
    var title: String {
        switch self {
        case .tabs: "Spaces and tabs"
        case .bookmarks: "Bookmarks"
        case .history: "Browsing history"
        case .passwords: "Passwords"
        case .cookies: "Website sign-ins"
        case .cards: "Payment cards"
        case .addresses: "Addresses"
        case .extensions: "Extensions"
        }
    }
    var detail: String {
        switch self {
        case .tabs: "Keep your pins and folders. Open tabs are optional."
        case .bookmarks: "Keep folders and add missing links."
        case .history: "Bring visited pages over; agent access stays separate."
        case .passwords: "Copy saved passwords into Radius."
        case .cookies: "Bring website sessions; some sites may ask you to sign in."
        case .cards: "Bring payment details into autofill."
        case .addresses: "Names, addresses, phone numbers, and email."
        case .extensions: "Reinstall store copies. Settings and sign-ins stay behind."
        }
    }
    var needsKey: Bool { [.passwords, .cookies, .cards].contains(self) }
    var artwork: String {
        switch self {
        case .tabs: "spaces"
        case .bookmarks: "bookmark"
        case .history: "startup"
        case .passwords, .cookies: "privacy"
        case .cards, .addresses: "account"
        case .extensions: "extensions"
        }
    }
    var sampleCount: Int {
        switch self {
        case .tabs: 24
        case .bookmarks: 23
        case .history: 420
        case .passwords: 67
        case .cookies: 128
        case .cards: 5
        case .addresses: 1
        case .extensions: 1
        }
    }
}

enum ImportStage: String, CaseIterable, Identifiable {
    case welcome, sources, profiles, safariExport, file, categories, spaces, extensions
    case destination, review, access, progress, results, cleanup, activity, hub, preferences, apple, unavailable
    var id: String { rawValue }
    var title: String {
        switch self {
        case .welcome: "Welcome"
        case .sources: "Choose source"
        case .profiles: "Choose profiles"
        case .safariExport: "Safari export"
        case .file: "Choose file"
        case .categories: "Choose data"
        case .spaces: "Choose spaces"
        case .extensions: "Choose extensions"
        case .destination: "Destinations"
        case .review: "Review"
        case .access: "Access"
        case .progress: "Progress"
        case .results: "Results"
        case .cleanup: "Export cleanup"
        case .activity: "Import activity"
        case .hub: "Import data"
        case .preferences: "History preferences"
        case .apple: "Apple Passwords"
        case .unavailable: "Source unavailable"
        }
    }
}

enum StubOutcome: String, CaseIterable, Identifiable {
    case success, partial, duplicates, failure, empty, unavailable
    var id: String { rawValue }
    var title: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }
}

enum ImportedSpaceIcon: Hashable {
    case emoji(String)
    case symbol(String)
    case image(Data)
}

/// Source-owned visual identity, kept independently of destination names.
/// Arc supplies its icon and color; Dia supplies its color without an invented icon.
struct ImportedSpaceAppearance: Hashable {
    let colorRGB: Int?
    let icon: ImportedSpaceIcon?
}

/// Same presentation inputs as the existing Arc NUX: title/domain/favicon
/// previews and folder names. Data is already read by discovery, never by a view.
struct ImportedTabPreview: Identifiable, Hashable {
    let title: String
    let domain: String
    var faviconData: Data? = nil
    var id: String { domain + "/" + title }
}
struct ImportedSpaceContents: Hashable {
    let previewItems: [ImportedTabPreview]
    let folderNames: [String]
    let openTabItems: [ImportedTabPreview]
}

struct ImportSpacePreviewItem: Identifiable {
    let id: String
    let name: String
    let sourceLabel: String
    let source: ImportSource
    let profileID: String
    let profileName: String
    let sourceName: String
    let appearance: ImportedSpaceAppearance
    let contents: ImportedSpaceContents
    let caption: String
    let importedCategories: [ImportCategory]
    let hasImportedTabs: Bool
}

struct SourceSpace: Identifiable, Hashable {
    let id: String
    let name: String
    let pins: Int
    let openTabs: Int
    let appearance: ImportedSpaceAppearance
    let contents: ImportedSpaceContents
}
struct SourceProfile: Identifiable, Hashable {
    let id: String
    let source: ImportSource
    let name: String
    let spaces: [SourceSpace]
}
struct ProfileDestination: Equatable {
    var profile: String
    var newProfile: Bool
    var spaces: [String: String]
}

enum WorkStatus: String, Codable {
    case queued, importing, imported, duplicate, empty, blocked, failed, stopped
    var title: String {
        switch self {
        case .queued: "Queued"
        case .importing: "Importing"
        case .imported: "Imported"
        case .duplicate: "Already present"
        case .empty: "Source empty"
        case .blocked: "Access blocked"
        case .failed: "Failed"
        case .stopped: "Stopped"
        }
    }
    var retryable: Bool { [.blocked, .failed, .stopped].contains(self) }
}
struct ImportWork: Identifiable {
    let id: String
    let source: ImportSource
    let profileID: String
    let profileName: String
    let destination: String
    let category: ImportCategory
    var spaceMappings: [String: String] = [:]
    var spaceAppearances: [String: ImportedSpaceAppearance] = [:]
    var spaceContents: [String: ImportedSpaceContents] = [:]
    var includesOpenTabs = true
    var count: Int
    var status: WorkStatus = .queued
    var detail = ""
}
struct ImportCategoryResult: Identifiable {
    let category: ImportCategory
    let items: [ImportWork]
    var id: ImportCategory { category }
    var profileCount: Int { Set(items.map(\.profileID)).count }
    var addedCount: Int { items.filter { $0.status == .imported }.reduce(0) { $0 + $1.count } }
    var existingCount: Int { items.filter { $0.status == .duplicate }.reduce(0) { $0 + $1.count } }
    var unfinishedCount: Int { items.filter { $0.status.retryable }.count }
    var pending: Bool { items.contains { [.queued, .importing].contains($0.status) } }
    var status: String {
        if pending { return items.contains { $0.status == .importing } ? "Importing" : "Waiting" }
        if unfinishedCount > 0 { return "Needs attention" }
        if items.allSatisfy({ $0.status == .empty }) { return "Nothing found" }
        if !items.contains(where: { $0.status == .imported }) { return "Already present" }
        return "Imported"
    }
    var detail: String {
        let profiles = "\(profileCount) profile\(profileCount == 1 ? "" : "s")"
        if pending { return "\(items.reduce(0) { $0 + $1.count }) items across \(profiles)." }
        var result = "\(addedCount) added across \(profiles)."
        if existingCount > 0 { result += " \(existingCount) already present." }
        if unfinishedCount > 0 { result += " \(unfinishedCount) need another try." }
        return result
    }
}

struct ImportRun: Identifiable {
    let id: UUID
    let createdAt: Date
    var items: [ImportWork]
    let label: String
    var running: Bool = false
    var needsCleanup: Bool = false
    var categoryResults: [ImportCategoryResult] {
        ImportCategory.allCases.compactMap { category in
            let work = items.filter { $0.category == category }
            return work.isEmpty ? nil : .init(category: category, items: work)
        }
    }
}

protocol ImportBackend {
    func discover(_ source: ImportSource) -> [SourceProfile]
    func result(for work: ImportWork, outcome: StubOutcome, allowAccess: Bool, ordinal: Int) -> ImportWork
}

/// Only synthetic records. This backend never opens browser databases, Keychain,
/// Contacts, or export contents, and never installs an extension.
struct StubImportBackend: ImportBackend {
    private static func tab(title: String, domain: String) -> ImportedTabPreview {
        let data = Bundle.main.url(forResource: domain, withExtension: "png", subdirectory: "FixtureFavicons")
            .flatMap { try? Data(contentsOf: $0) }
        return ImportedTabPreview(title: title, domain: domain, faviconData: data)
    }

    func discover(_ source: ImportSource) -> [SourceProfile] {
        let names = source.hasSpaces ? ["Personal", "Work"] : ["Personal"]
        return names.map { name in
            let id = "\(source.rawValue)/\(name.lowercased())"
            let spaces = source.hasSpaces ? (name == "Personal" ? ["Personal", "Reading"] : ["Work"]) : ["Imported from \(source.title)"]
            return SourceProfile(id: id, source: source, name: name, spaces: spaces.enumerated().map {
                let index = name == "Work" ? 2 : $0.offset
                // Illustrative source metadata; real adapters supply the original values.
                let arcColors = [0x9675CF, 0xD6A14A, 0x6592CF]
                let diaColors = [0xD78EA2, 0xC7A369, 0x67A894]
                let appearance = ImportedSpaceAppearance(
                    colorRGB: source == .arc ? arcColors[index] : source == .dia ? diaColors[index] : nil,
                    icon: source == .arc ? .emoji(["🌿", "📚", "💼"][index]) : nil)
                let sites: [[(String, String)]] = [
                    [("YouTube", "youtube.com"), ("Calendar", "calendar.google.com"), ("Maps", "maps.google.com"), ("Spotify", "open.spotify.com"), ("Recipes", "nytimes.com"), ("Weekend plans", "notion.so")],
                    [("Wikipedia", "wikipedia.org"), ("Readwise", "readwise.io"), ("Pocket", "getpocket.com"), ("Are.na", "are.na"), ("Design notes", "figma.com"), ("Reading list", "notion.so")],
                    [("GitHub", "github.com"), ("Figma", "figma.com"), ("Linear", "linear.app"), ("Docs", "docs.google.com"), ("Project brief", "notion.so"), ("Release plan", "linear.app")]
                ]
                let contents = ImportedSpaceContents(
                    previewItems: sites[index].map { Self.tab(title: $0.0, domain: $0.1) },
                    folderNames: [["Travel", "Everyday"], ["To read", "Inspiration"], ["Projects", "Reference"]][index],
                    openTabItems: [Self.tab(title: index == 2 ? "Team inbox" : "Inbox", domain: "mail.google.com"), Self.tab(title: "Untitled document", domain: "docs.google.com")])
                return SourceSpace(id: "\(id)/\($0.offset)", name: $0.element, pins: 6 + $0.offset * 3, openTabs: 12, appearance: appearance, contents: contents)
            })
        }
    }
    func result(for work: ImportWork, outcome: StubOutcome, allowAccess: Bool, ordinal: Int) -> ImportWork {
        var result = work
        if !allowAccess && ((work.source.isBrowser && work.category.needsKey) || work.source == .contacts) {
            result.status = .blocked
            result.detail = "Access was not granted. This data was not checked for duplicates."
        } else {
            switch outcome {
            case .success, .unavailable:
                result.status = .imported; result.detail = "\(work.count) added. Existing items kept."
            case .partial:
                result.status = ordinal % 3 == 0 ? .failed : .imported
                result.detail = result.status == .failed ? "The source could not finish reading this category. Retry this part." : "\(work.count) added. Existing items kept."
            case .duplicates:
                result.status = .duplicate; result.detail = "\(work.count) checked; all already present."
            case .empty:
                result.status = .empty; result.detail = "Source was readable but contained no records for this category."
            case .failure:
                result.status = .failed; result.detail = "The source data could not be read. Choose another file or retry."
            }
        }
        return result
    }
}

@MainActor
final class ImportFlowManager: ObservableObject {
    @Published var stage: ImportStage = .welcome
    @Published var entryIsSettings = false
    @Published var outcome: StubOutcome = .success
    @Published var sources: Set<ImportSource> = [.arc]
    @Published var selectedProfiles: Set<String> = []
    @Published var selectedSpaces: Set<String> = []
    @Published var categories: Set<ImportCategory> = Set(ImportCategory.allCases)
    @Published var reviewCategoryOverrides: [String: [ImportCategory: Bool]] = [:]
    @Published var isCustomizing = false
    @Published var destinations: [String: ProfileDestination] = [:]
    @Published var radiusProfiles = ["Personal", "Work"]
    @Published var includeOpenTabs = true
    @Published var selectedExtensions: Set<String> = ["Google Docs Offline"]
    @Published var fileName: String?
    @Published var fileError: String?
    @Published var runs: [ImportRun] = []
    @Published var selectedRunID: UUID?
    @Published var suggestions = true
    @Published var agentHistory = false
    @Published var alert: String?
    private var history: [ImportStage] = []
    private let backend: any ImportBackend
    private var task: Task<Void, Never>?
    private var generation = UUID()

    init(backend: any ImportBackend = StubImportBackend()) { self.backend = backend; discover() }
    var orderedSources: [ImportSource] { ImportSource.allCases.filter(sources.contains) }
    var profiles: [SourceProfile] { orderedSources.flatMap(backend.discover) }
    var chosenProfiles: [SourceProfile] { profiles.filter { selectedProfiles.contains($0.id) } }
    var availableCategories: [ImportCategory] { ImportCategory.allCases.filter { c in orderedSources.contains { $0.categories.contains(c) } } }
    var sourceLabel: String { orderedSources.map(\.title).joined(separator: ", ") }
    var currentRun: ImportRun? { runs.first { $0.id == selectedRunID } }
    var isRunning: Bool { runs.contains(where: \.running) }
    var needsAccess: Bool { makePlan().contains { $0.source == .contacts || ($0.source.isBrowser && $0.category.needsKey) } }
    var canContinue: Bool {
        switch stage {
        case .welcome, .sources: return !sources.isEmpty
        case .profiles: return !selectedProfiles.isEmpty
        case .file, .safariExport: return fileName != nil && fileError == nil
        case .categories: return !categories.isEmpty
        case .spaces: return chosenProfiles.contains { p in p.spaces.contains { selectedSpaces.contains($0.id) } }
        case .extensions: return !selectedExtensions.isEmpty
        case .review: return !makePlan().isEmpty && !isRunning
        default: return true
        }
    }
    func navigate(_ next: ImportStage) { history.append(stage); stage = next }
    func back() {
        if isCustomizing { finishCustomization(); return }
        stage = history.popLast() ?? .welcome
    }
    func customize(_ step: ImportStage) { isCustomizing = true; stage = step }
    func finishCustomization() { isCustomizing = false; stage = .review }
    func selectedCategories(for profile: SourceProfile) -> Set<ImportCategory> {
        Set(profile.source.categories.filter {
            reviewCategoryOverrides[profile.id]?[$0] ?? categories.contains($0)
        })
    }
    func reviewCategoriesSelected(_ group: Set<ImportCategory>, profileID: String) -> Bool {
        guard let profile = profiles.first(where: { $0.id == profileID }) else { return false }
        let supported = group.intersection(profile.source.categories)
        return !supported.isEmpty && supported.isSubset(of: selectedCategories(for: profile)) &&
            (!supported.contains(.extensions) || !selectedExtensions.isEmpty)
    }
    func setReviewCategories(_ group: Set<ImportCategory>, profileID: String, selected: Bool) {
        guard let profile = profiles.first(where: { $0.id == profileID }) else { return }
        for category in group.intersection(profile.source.categories) {
            reviewCategoryOverrides[profileID, default: [:]][category] = selected
        }
        if selected && group.contains(.extensions) && selectedExtensions.isEmpty {
            selectedExtensions.insert("Google Docs Offline")
        }
    }

    /// Space selections imply their owning source profiles.
    func setPreviewSpaceSelected(_ item: ImportSpacePreviewItem, selected: Bool) {
        guard item.hasImportedTabs else {
            if selected { selectedProfiles.insert(item.profileID) }
            else { selectedProfiles.remove(item.profileID) }
            return
        }
        if selected {
            selectedSpaces.insert(item.id)
            selectedProfiles.insert(item.profileID)
        } else {
            selectedSpaces.remove(item.id)
            if item.source.isBrowser,
               let profile = profiles.first(where: { $0.id == item.profileID }),
               !profile.spaces.contains(where: { selectedSpaces.contains($0.id) }) {
                selectedProfiles.remove(item.profileID)
            }
        }
    }

    /// One presentation model for every browser, respecting its selected capabilities.
    /// A data-only export previews the existing destination, never fabricated source tabs.
    var browserPreviewItems: [ImportSpacePreviewItem] { previewItems(includeUnselected: false) }
    var browserPreviewCandidates: [ImportSpacePreviewItem] { previewItems(includeUnselected: true) }
    var includedBrowserPreviewItems: [ImportSpacePreviewItem] {
        browserPreviewCandidates.filter {
            selectedProfiles.contains($0.profileID) && (!$0.hasImportedTabs || selectedSpaces.contains($0.id))
        }
    }
    private func previewItems(includeUnselected: Bool) -> [ImportSpacePreviewItem] {
        let plan = makePlan()
        return (includeUnselected ? profiles : chosenProfiles).filter { $0.source.hasBrowserPreview }.flatMap { profile in
            let plannedCategories = includeUnselected ? categories : Set(plan.filter { $0.profileID == profile.id }.map(\.category))
            let selected = profile.source.categories.filter { plannedCategories.contains($0) }
            guard !selected.isEmpty else { return [ImportSpacePreviewItem]() }
            if selected.contains(.tabs) {
                return profile.spaces.filter { includeUnselected || selectedSpaces.contains($0.id) }.map { space in
                    ImportSpacePreviewItem(id: space.id,
                        name: destinations[profile.id]?.spaces[space.id] ?? space.name,
                        sourceLabel: "\(profile.source.title) · \(profile.name)",
                        source: profile.source, profileID: profile.id, profileName: profile.name,
                        sourceName: profile.source.hasSpaces ? space.name : "Tabs",
                        appearance: space.appearance, contents: space.contents,
                        caption: "\(space.pins) pins" + (includeOpenTabs ? " · \(space.openTabs) open tabs" : ""),
                        importedCategories: selected, hasImportedTabs: true)
                }
            }
            return [ImportSpacePreviewItem(id: profile.id + "/saved-data", name: "Default",
                sourceLabel: "\(profile.source.title) · \(profile.name)",
                source: profile.source, profileID: profile.id, profileName: profile.name,
                sourceName: "Saved data", appearance: .init(colorRGB: nil, icon: nil),
                contents: .init(previewItems: [], folderNames: [], openTabItems: []),
                caption: "To \(destinations[profile.id]?.profile ?? "Personal")",
                importedCategories: selected, hasImportedTabs: false)]
        }
    }

    func chooseSource(_ source: ImportSource, multiple: Bool = false) {
        if multiple && source.isBrowser {
            sources = sources.filter(\.isBrowser)
            if sources.contains(source) { sources.remove(source) } else { sources.insert(source) }
        } else { sources = [source] }
        fileName = nil; fileError = nil
        categories = Set(availableCategories)
        discover()
    }
    func discover() {
        reviewCategoryOverrides.removeAll()
        selectedProfiles = Set(profiles.map(\.id))
        selectedSpaces = Set(profiles.flatMap(\.spaces).map(\.id))
        for p in profiles where destinations[p.id] == nil {
            // Browser identities are never merged into an existing account boundary
            // merely because their display names match. Files target the current profile.
            let name = p.source.isBrowser ? "\(p.name) from \(p.source.title)" : "Personal"
            if !radiusProfiles.contains(name) { radiusProfiles.append(name) }
            destinations[p.id] = ProfileDestination(profile: name, newProfile: p.source.isBrowser, spaces: Dictionary(uniqueKeysWithValues: p.spaces.map { ($0.id, $0.name) }))
        }
    }
    func advance() {
        guard canContinue else { return }
        if isCustomizing { finishCustomization(); return }
        switch stage {
        case .welcome, .sources:
            if outcome == .unavailable { navigate(.unavailable) }
            else if sources == [.safari] { navigate(.safariExport) }
            else if sources.first?.isFile == true { navigate(.file) }
            else if sources == [.contacts] { navigate(.review) }
            else if sources == [.extensions] { navigate(.extensions) }
            else { navigate(.review) }
        case .profiles, .categories, .spaces, .extensions, .destination, .file, .safariExport: navigate(.review)
        case .review: if needsAccess { navigate(.access) } else { start() }
        case .results: navigate(currentRun?.needsCleanup == true ? .cleanup : .hub)
        case .cleanup: finishCleanup(moveToTrash: false)
        case .apple: navigate(.hub)
        default: break
        }
    }
    func setDestination(_ profileID: String, name: String, isNew: Bool = false) {
        guard var dest = destinations[profileID] else { return }
        dest.profile = name; dest.newProfile = isNew; destinations[profileID] = dest
    }
    func createProfile(_ name: String, for profileID: String) {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        if !radiusProfiles.contains(clean) { radiusProfiles.append(clean) }
        setDestination(profileID, name: clean, isNew: true)
    }
    func setSpace(_ profileID: String, spaceID: String, name: String) {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        destinations[profileID]?.spaces[spaceID] = clean
    }
    func useSampleFile() {
        fileError = nil
        fileName = sources.contains(.safari) ? "Safari Export.zip" : sources.contains(.passwordCSV) ? "Passwords.csv" : sources.contains(.bookmarkHTML) ? "Bookmarks.html" : "History.json"
    }
    /// Filename-only picker validation. Contents always come from synthetic fixtures.
    func chooseFile(_ url: URL) {
        let ext = url.pathExtension.lowercased()
        let allowed = sources.contains(.safari) ? ["zip"] : sources.contains(.bookmarkHTML) ? ["html", "htm"] : sources.contains(.historyFile) ? ["json", "csv"] : ["csv"]
        fileName = url.lastPathComponent
        fileError = allowed.contains(ext) ? nil : "Choose a \(allowed.joined(separator: " or ")) export. This file type is not supported."
    }
    func makePlan() -> [ImportWork] {
        chosenProfiles.flatMap { p in
            ImportCategory.allCases.filter { selectedCategories(for: p).contains($0) }.compactMap { category in
                let spaces = p.spaces.filter { selectedSpaces.contains($0.id) }
                if category == .tabs && spaces.isEmpty { return nil }
                if category == .extensions && selectedExtensions.isEmpty { return nil }
                let count = category == .tabs ? spaces.reduce(0) { $0 + $1.pins + (includeOpenTabs ? $1.openTabs : 0) } : category == .extensions ? selectedExtensions.count : category.sampleCount
                let mappings = category == .tabs ? Dictionary(uniqueKeysWithValues: spaces.map { ($0.id, destinations[p.id]?.spaces[$0.id] ?? $0.name) }) : [:]
                let appearances = category == .tabs ? Dictionary(uniqueKeysWithValues: spaces.map { ($0.id, $0.appearance) }) : [:]
                let contents = category == .tabs ? Dictionary(uniqueKeysWithValues: spaces.map { ($0.id, $0.contents) }) : [:]
                return ImportWork(id: "\(p.id)/\(category.rawValue)", source: p.source, profileID: p.id, profileName: p.name, destination: destinations[p.id]?.profile ?? "Personal", category: category, spaceMappings: mappings, spaceAppearances: appearances, spaceContents: contents, includesOpenTabs: includeOpenTabs, count: count)
            }
        }
    }
    func start(allowAccess: Bool = true) {
        guard !isRunning else { selectedRunID = runs.first(where: \.running)?.id; stage = .progress; return }
        let items = makePlan(); guard !items.isEmpty else { return }
        let run = ImportRun(id: UUID(), createdAt: Date(), items: items, label: sourceLabel, needsCleanup: fileName != nil)
        runs.insert(run, at: 0); selectedRunID = run.id
        execute(runID: run.id, ids: Set(items.map(\.id)), allowAccess: allowAccess, result: outcome)
    }
    func retry(_ itemID: String? = nil) {
        guard !isRunning, let run = currentRun else { return }
        let ids = Set(run.items.filter { $0.status.retryable && (itemID == nil || itemID == $0.id) }.map(\.id))
        guard !ids.isEmpty else { return }
        execute(runID: run.id, ids: ids, allowAccess: true, result: .success)
    }
    private func execute(runID: UUID, ids: Set<String>, allowAccess: Bool, result: StubOutcome) {
        generation = UUID(); let token = generation
        guard let runIndex = runs.firstIndex(where: { $0.id == runID }) else { return }
        runs[runIndex].running = true
        for i in runs[runIndex].items.indices where ids.contains(runs[runIndex].items[i].id) { runs[runIndex].items[i].status = .queued }
        stage = .progress
        task = Task { [weak self] in
            guard let self else { return }
            for id in ids.sorted() {
                guard !Task.isCancelled, self.generation == token,
                      let r = self.runs.firstIndex(where: { $0.id == runID }),
                      let i = self.runs[r].items.firstIndex(where: { $0.id == id }) else { return }
                self.runs[r].items[i].status = .importing
                do { try await Task.sleep(for: .milliseconds(450)) } catch { return }
                guard !Task.isCancelled, self.generation == token else { return }
                self.runs[r].items[i] = self.backend.result(for: self.runs[r].items[i], outcome: result, allowAccess: allowAccess, ordinal: i)
            }
            if let r = self.runs.firstIndex(where: { $0.id == runID }) { self.runs[r].running = false }
            if self.stage == .progress && self.selectedRunID == runID { self.stage = .results }
        }
    }
    func stop() {
        task?.cancel(); generation = UUID()
        for r in runs.indices where runs[r].running {
            runs[r].running = false
            for i in runs[r].items.indices where [.queued, .importing].contains(runs[r].items[i].status) {
                runs[r].items[i].status = .stopped; runs[r].items[i].detail = "Stopped before completion. Already imported items were kept."
            }
        }
        stage = .results
    }
    func finishCleanup(moveToTrash: Bool) {
        if moveToTrash, let r = runs.firstIndex(where: { $0.id == selectedRunID }) { runs[r].needsCleanup = false }
        // Simulated cleanup only: never move a user-selected file.
        navigate(.hub)
    }
    func openRun(_ id: UUID) { selectedRunID = id; navigate(currentRun?.running == true ? .progress : .results) }
    func loadScenario(_ source: ImportSource, stage: ImportStage = .sources) {
        guard !isRunning else { alert = "Stop the current stub import before loading another scenario."; return }
        history = []; isCustomizing = false; chooseSource(source); self.stage = stage
        if stage == .categories || stage == .review || stage == .access || stage == .spaces { categories = Set(source.categories) }
        if source.isFile || source == .safari { useSampleFile() }
    }
    func seedResult(_ result: StubOutcome) {
        guard !isRunning else { return }
        let items = makePlan().enumerated().map { backend.result(for: $0.element, outcome: result, allowAccess: true, ordinal: $0.offset) }
        let run = ImportRun(id: UUID(), createdAt: Date(), items: items, label: sourceLabel, needsCleanup: fileName != nil)
        runs.insert(run, at: 0); selectedRunID = run.id; stage = .results
    }
}
