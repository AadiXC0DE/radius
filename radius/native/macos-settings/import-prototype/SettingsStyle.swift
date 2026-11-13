import AppKit
import SwiftUI

// Geometry and color values are generated from the existing native Settings
// sources by prepare-resources.py. The Miniatures are those exact embedded PNGs.
enum SettingsStyle {
    static let motion = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1000
    static func color(_ value: Int) -> Color {
        Color(red: Double((value >> 16) & 255) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
}

struct SettingsArtwork: View {
    let name: String
    var size: CGFloat = 24
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    var body: some View {
        let points = size <= 28 ? 24 : 56
        let key = "\(name)-\(points)-\(scheme == .dark ? "dark" : "light")"
        if let url = Bundle.main.url(forResource: key, withExtension: "png", subdirectory: "SettingsArtwork"),
           let image = NSImage(contentsOf: url), contrast != .increased {
            Image(nsImage: image).resizable().interpolation(.high).scaledToFit().frame(width: size, height: size).accessibilityHidden(true)
        } else {
            Image(systemName: "square.and.arrow.down").resizable().scaledToFit().frame(width: size * 0.7, height: size * 0.7).frame(width: size, height: size).accessibilityHidden(true)
        }
    }
}
struct BrowserArtwork: View {
    let source: ImportSource
    var size: CGFloat = 32
    var body: some View {
        if let url = Bundle.main.url(forResource: source.rawValue + "-logo", withExtension: "png", subdirectory: "BrowserArtwork"), let image = NSImage(contentsOf: url) {
            Image(nsImage: image).resizable().scaledToFit().frame(width: size, height: size).accessibilityHidden(true)
        } else { SettingsArtwork(name: source.artwork, size: size) }
    }
}

struct SafariExportIllustration: View {
    var body: some View {
        if let url = Bundle.main.url(forResource: "safari-export-menu", withExtension: "png", subdirectory: "BrowserArtwork"),
           let image = NSImage(contentsOf: url),
           let original = image.cgImage(forProposedRect: nil, context: nil, hints: nil),
           // Focus the existing artwork on the export command and neighboring rows.
           let detail = original.cropping(to: CGRect(x: Double(original.width) * 0.27,
                                                     y: Double(original.height) * 0.52,
                                                     width: Double(original.width) * 0.73,
                                                     height: Double(original.height) * 0.43)) {
            Image(decorative: detail, scale: 1).resizable().scaledToFit()
                .accessibilityLabel("Safari File menu with Export Browsing Data to File highlighted")
        }
    }
}

struct RadiusAppArtwork: View {
    var size: CGFloat = 56
    var body: some View {
        if let url = Bundle.main.url(forResource: "RadiusIcon", withExtension: "png"), let image = NSImage(contentsOf: url) {
            Image(nsImage: image).resizable().scaledToFit().frame(width: size, height: size).accessibilityLabel("Radius")
        } else { SettingsArtwork(name: "about", size: size) }
    }
}

struct ImportedSpaceMark: View {
    let appearance: ImportedSpaceAppearance
    var size: CGFloat = 36
    @Environment(\.colorScheme) private var scheme
    private var tint: Color { appearance.colorRGB.map(SettingsStyle.color) ?? Color.secondary }
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.28)
                .fill(tint.opacity(scheme == .dark ? 0.40 : 0.23))
            if let icon = appearance.icon {
                switch icon {
                case .emoji(let value): Text(value).font(.system(size: size * 0.56))
                case .symbol(let name): Image(systemName: name).font(.system(size: size * 0.48)).foregroundStyle(.primary)
                case .image(let data):
                    if let image = NSImage(data: data) { Image(nsImage: image).resizable().scaledToFit().padding(size * 0.16) }
                }
            } else {
                // Dia's identity is its color, not an invented space glyph.
                Circle().fill(tint).frame(width: size * 0.38, height: size * 0.38)
            }
        }.frame(width: size, height: size).accessibilityHidden(true)
    }
}

struct ImportedSpaceTile: View {
    let name: String
    let caption: String
    let appearance: ImportedSpaceAppearance
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    private var tint: Color { appearance.colorRGB.map(SettingsStyle.color) ?? Color.secondary }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ImportedSpaceMark(appearance: appearance, size: 38)
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.system(size: 14, weight: .semibold)).fixedSize(horizontal: false, vertical: true)
                Text(caption).font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
            .background(tint.opacity(scheme == .dark ? 0.20 : 0.12), in: RoundedRectangle(cornerRadius: SettingsTokens.groupRadius))
            .overlay(alignment: .top) {
                UnevenRoundedRectangle(topLeadingRadius: SettingsTokens.groupRadius, topTrailingRadius: SettingsTokens.groupRadius)
                    .fill(tint).frame(height: 4)
            }
            .overlay { if contrast == .increased { RoundedRectangle(cornerRadius: SettingsTokens.groupRadius).stroke(Color.primary.opacity(0.6)) } }
            .accessibilityElement(children: .combine)
    }
}

/// Checkable source rows sit beside the destination preview. Unchecked
/// candidates remain available so users can bring them back without Customize.
struct ImportedSpaceBrowserPreview: View {
    @ObservedObject var flow: ImportFlowManager
    @State private var selectedID: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var items: [ImportSpacePreviewItem] { flow.browserPreviewCandidates }
    private var previewItems: [ImportSpacePreviewItem] { flow.includedBrowserPreviewItems }
    private var active: ImportSpacePreviewItem? { previewItems.first { $0.id == selectedID } ?? previewItems.first }
    private func included(_ item: ImportSpacePreviewItem) -> Bool {
        flow.selectedProfiles.contains(item.profileID) && (!item.hasImportedTabs || flow.selectedSpaces.contains(item.id))
    }
    private func checkSpace(_ item: ImportSpacePreviewItem, _ checked: Bool) {
        let previousID = active?.id
        flow.setPreviewSpaceSelected(item, selected: checked)
        selectedID = previewItems.first { $0.id == previousID }?.id ?? previewItems.first?.id
    }
    private func usesProfileCard(_ item: ImportSpacePreviewItem) -> Bool {
        // File-based browser imports have one saved-data preview per profile;
        // the profile itself is the selectable unit, not a second "Saved data" row.
        !item.hasImportedTabs || (item.source.isBrowser && !item.source.hasSpaces)
    }
    private func spaceCard(_ item: ImportSpacePreviewItem) -> some View {
        let name = usesProfileCard(item) ? item.profileName : item.sourceName
        return Button { checkSpace(item, !included(item)) } label: {
            HStack(spacing: 8) {
                if usesProfileCard(item) { BrowserArtwork(source: item.source, size: 22) }
                else { ImportedSpaceMark(appearance: item.appearance, size: 22) }
                Text(name).font(.system(size: 12, weight: .medium)).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "checkmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary).opacity(included(item) ? 1 : 0)
                    .frame(width: 12)
            }.padding(.horizontal, 8).frame(height: 36)
                .frame(maxWidth: .infinity).contentShape(Rectangle())
        }.buttonStyle(SettingsCardButtonStyle(selected: false, showsOutline: false))
            .accessibilityLabel("Import \(name)")
            .accessibilityValue(included(item) ? "Included" : "Not included")
            .accessibilityAddTraits(included(item) ? .isSelected : [])
            .help(included(item) ? "Exclude \(name)" : "Include \(name)")
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 18) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(items) { item in spaceCard(item) }
                    }
                }.frame(width: 212, height: 400).padding(.top, 8)
                GeometryReader { geometry in
                    if let item = active {
                        RadiusImportBrowserWindowPreview(item: item, items: previewItems,
                            includeOpenTabs: flow.includeOpenTabs, onSelectSpace: { selectedID = $0 })
                            .frame(width: 760, height: 400)
                            .background(Color(nsColor: .windowBackgroundColor))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                            .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5) }
                            .shadow(color: .black.opacity(0.12), radius: 6, x: 0, y: 3)
                            .padding(.top, 8).padding(.leading, 8)
                            .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
                            .clipped()
                            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: item.id)
                    } else {
                        VStack(spacing: 10) {
                            Image(systemName: "sidebar.left").font(.system(size: 28)).foregroundStyle(.tertiary)
                            Text("No spaces selected").font(.system(size: 13, weight: .medium)).foregroundStyle(.secondary)
                        }.frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(Color.primary.opacity(0.025), in: RoundedRectangle(cornerRadius: 14))
                            .padding(8)
                    }
                }.frame(height: 416).accessibilityLabel("Preview in Radius")
            }
        }
    }

}

private struct RadiusImportBrowserWindowPreview: View {
    let item: ImportSpacePreviewItem
    let items: [ImportSpacePreviewItem]
    let includeOpenTabs: Bool
    let onSelectSpace: (String) -> Void
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        HStack(spacing: 0) {
            RadiusSidebarImportPreview(name: item.name, appearance: item.appearance,
                contents: item.contents, includeOpenTabs: includeOpenTabs,
                spaces: items.map { ImportPreviewSpaceIdentity(id: $0.id, name: $0.name, appearance: $0.appearance) },
                selectedSpaceID: item.id, onSelectSpace: onSelectSpace)
                .frame(width: RadiusNativeTabMetrics.radiusDefaults.sidebarWidth)
            RadiusImportBlankPagePreview()
                .padding(6)
        }
        .background(RadiusImportWindowBackdrop(colorRGB: item.appearance.colorRGB, dark: scheme == .dark))
    }
}

/// One window material spans the sidebar and the inset page's surrounding frame.
private struct RadiusImportWindowBackdrop: NSViewRepresentable {
    let colorRGB: Int?
    let dark: Bool
    func makeNSView(context: Context) -> RadiusImportWindowBackdropView { RadiusImportWindowBackdropView() }
    func updateNSView(_ view: RadiusImportWindowBackdropView, context: Context) {
        view.update(colorRGB: colorRGB, dark: dark)
    }
}

@MainActor
private final class RadiusImportWindowBackdropView: NSView {
    private let glass = RadiusNativeGlassEffectView(frame: .zero, placement: .overlay, cornerRadius: 14)
    private let wash = NSView(frame: .zero)
    init() {
        super.init(frame: .zero)
        glass.autoresizingMask = [.width, .height]
        wash.autoresizingMask = [.width, .height]
        wash.wantsLayer = true
        wash.layer?.cornerRadius = 14
        addSubview(glass); addSubview(wash)
        setAccessibilityHidden(true)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func layout() {
        super.layout(); glass.frame = bounds; wash.frame = bounds
    }
    func update(colorRGB: Int?, dark: Bool) {
        appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let rgb = colorRGB ?? 0x808080
        let color = NSColor(srgbRed: Double((rgb >> 16) & 255)/255,
            green: Double((rgb >> 8) & 255)/255, blue: Double(rgb & 255)/255, alpha: 1)
        glass.solidColor = dark ? NSColor(srgbRed: 0.12, green: 0.12, blue: 0.13, alpha: 1)
            : NSColor(srgbRed: 0.96, green: 0.96, blue: 0.97, alpha: 1)
        glass.setTintColor(color.withAlphaComponent(0.12))
        CATransaction.begin(); CATransaction.setDisableActions(true)
        wash.layer?.backgroundColor = color.withAlphaComponent(dark ? 0.096 : 0.12).cgColor
        CATransaction.commit()
    }
}

private struct RadiusImportBlankPagePreview: NSViewRepresentable {
    @Environment(\.colorScheme) private var scheme
    func makeNSView(context: Context) -> RadiusNativeBlankPageView { RadiusNativeBlankPageView(frame: .zero) }
    func updateNSView(_ view: RadiusNativeBlankPageView, context: Context) {
        view.update(dark: scheme == .dark, emptyWindow: false)
    }
}

struct ImportedSpaceRow<Accessory: View>: View {
    let space: SourceSpace
    let detail: String
    @ViewBuilder var accessory: Accessory
    var body: some View {
        HStack(spacing: 12) {
            ImportedSpaceMark(appearance: space.appearance)
            VStack(alignment: .leading, spacing: 3) {
                Text(space.name).font(.system(size: 13, weight: .medium))
                Text(detail).font(.system(size: 11)).foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity, alignment: .leading)
            accessory
        }.padding(.horizontal, 12).padding(.vertical, 12)
    }
}

struct SettingsActionStyle: ButtonStyle {
    var prominent = false
    var plain = false
    func makeBody(configuration: Configuration) -> some View {
        SettingsActionStyleBody(label: configuration.label, isPressed: configuration.isPressed, prominent: prominent, plain: plain)
    }
}

private struct SettingsActionStyleBody<Label: View>: View {
    let label: Label
    let isPressed: Bool
    var prominent = false
    var plain = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hovered = false
    var body: some View {
        label
            .font(.system(size: 13))
            .foregroundStyle(prominent ? (scheme == .dark ? Color.black : Color.white) : Color.primary)
            .padding(.horizontal, 12)
            .frame(minHeight: SettingsTokens.controlHeight)
            .background {
                RoundedRectangle(cornerRadius: 8).fill(prominent ? (scheme == .dark ? Color.white : SettingsStyle.color(SettingsTokens.prominentLight)).opacity(enabled && isPressed ? 0.76 : enabled && hovered ? 0.88 : 1) : Color.primary.opacity(plain ? (enabled && isPressed ? 0.08 : enabled && hovered ? 0.04 : 0) : enabled && isPressed ? 0.14 : enabled && hovered ? 0.10 : 0.06))
            }
            .opacity(enabled ? 1 : 0.4)
            .contentShape(RoundedRectangle(cornerRadius: 8))
            .onHover { hovered = $0 }
            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: hovered)
            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: isPressed)
    }
}

struct SettingsCardButtonStyle: ButtonStyle {
    let selected: Bool
    var showsOutline = true
    func makeBody(configuration: Configuration) -> some View {
        SettingsCardButtonStyleBody(label: configuration.label, isPressed: configuration.isPressed, selected: selected, showsOutline: showsOutline)
    }
}

private struct SettingsCardButtonStyleBody<Label: View>: View {
    let label: Label
    let isPressed: Bool
    let selected: Bool
    let showsOutline: Bool
    @State private var hovered = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        label
            .background(Color.primary.opacity(enabled && isPressed ? 0.15 : enabled && hovered ? (selected ? 0.13 : 0.075) : selected ? 0.09 : 0.035), in: RoundedRectangle(cornerRadius: SettingsTokens.groupRadius))
            .overlay { if showsOutline { RoundedRectangle(cornerRadius: SettingsTokens.groupRadius).strokeBorder(Color.primary.opacity(selected ? 0.25 : enabled && hovered ? 0.16 : 0), lineWidth: 1) } }
            .contentShape(RoundedRectangle(cornerRadius: SettingsTokens.groupRadius))
            .opacity(enabled ? 1 : 0.4)
            .onHover { hovered = $0 }
            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: hovered)
            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: isPressed)
    }
}

struct SettingsSidebarButtonStyle: ButtonStyle {
    var selected = false
    func makeBody(configuration: Configuration) -> some View {
        SettingsSidebarButtonStyleBody(label: configuration.label, isPressed: configuration.isPressed, selected: selected)
    }
}

private struct SettingsSidebarButtonStyleBody<Label: View>: View {
    let label: Label
    let isPressed: Bool
    var selected = false
    @State private var hovered = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        label
            .background(Color.primary.opacity(enabled && isPressed ? 0.13 : selected ? (hovered ? 0.11 : 0.08) : enabled && hovered ? 0.05 : 0), in: RoundedRectangle(cornerRadius: 6))
            .contentShape(RoundedRectangle(cornerRadius: 6))
            .opacity(enabled ? 1 : 0.4)
            .onHover { hovered = $0 }
            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: hovered)
            .animation(reduceMotion ? nil : .easeOut(duration: SettingsStyle.motion), value: isPressed)
    }
}

struct SettingsMenuHover: ViewModifier {
    func body(content: Content) -> some View {
        content.menuStyle(.borderlessButton)
    }
}

struct SettingsGroup<Content: View>: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) { content }
            .background(SettingsStyle.color(scheme == .dark ? SettingsTokens.groupDark : SettingsTokens.groupLight), in: RoundedRectangle(cornerRadius: SettingsTokens.groupRadius))
            .overlay { if contrast == .increased { RoundedRectangle(cornerRadius: SettingsTokens.groupRadius).stroke(Color(nsColor: .separatorColor)) } }
    }
}
struct SettingsRule: View {
    var body: some View { Color.primary.opacity(0.06).frame(height: 1).padding(.horizontal, SettingsTokens.groupInset) }
}
struct SettingsRow<Accessory: View>: View {
    let title: String
    var detail: String = ""
    var artwork: String? = nil
    @ViewBuilder var accessory: Accessory
    var body: some View {
        HStack(spacing: 10) {
            if let artwork { SettingsArtwork(name: artwork) }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 13))
                if !detail.isEmpty { Text(detail).font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            accessory
        }.padding(.horizontal, SettingsTokens.groupInset)
            .padding(.vertical, 9)
            .frame(minHeight: detail.isEmpty ? SettingsTokens.rowHeight : SettingsTokens.captionedRowHeight)
    }
}
struct SettingsHeading: View {
    let title: String
    let subtitle: String
    var artwork = "download"
    var body: some View {
        VStack(spacing: 10) {
            SettingsArtwork(name: artwork, size: 56)
            Text(title).font(.system(size: 18, weight: .semibold)).multilineTextAlignment(.center)
            if !subtitle.isEmpty {
                Text(subtitle).font(.system(size: 12)).foregroundStyle(.secondary).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).frame(maxWidth: 470)
            }
        }.frame(maxWidth: .infinity).padding(.top, 10).padding(.bottom, 16)
    }
}
struct SettingsNote: View {
    let text: String
    var warning = false
    var body: some View {
        HStack(alignment: .top, spacing: 7) {
            Image(systemName: warning ? "exclamationmark.triangle" : "info.circle")
            Text(text).fixedSize(horizontal: false, vertical: true)
        }.font(.system(size: 11)).foregroundStyle(warning ? Color.orange : Color.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 5)
    }
}
struct SettingsMaterial: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .sidebar; view.blendingMode = .behindWindow; view.state = .followsWindowActiveState
        return view
    }
    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {}
}
