import AppKit
import SwiftUI

// The launcher compiles the browser's original style, glyph, text and glass
// sources alongside this fixture adapter. No browser state or engine is started.
extension RadiusNativeRGBA {
    var nsColor: NSColor { NSColor(srgbRed: red, green: green, blue: blue, alpha: alpha) }
}

struct ImportPreviewSpaceIdentity: Equatable {
    let id: String
    let name: String
    let appearance: ImportedSpaceAppearance
}

struct RadiusSidebarImportPreview: NSViewRepresentable {
    let name: String
    let appearance: ImportedSpaceAppearance
    let contents: ImportedSpaceContents
    let includeOpenTabs: Bool
    let spaces: [ImportPreviewSpaceIdentity]
    let selectedSpaceID: String
    let onSelectSpace: (String) -> Void
    @Environment(\.colorScheme) private var scheme
    func makeNSView(context: Context) -> RadiusImportSidebarView { RadiusImportSidebarView() }
    func updateNSView(_ view: RadiusImportSidebarView, context: Context) {
        view.configure(name: name, appearance: appearance, contents: contents,
                       openTabs: includeOpenTabs, dark: scheme == .dark,
                       spaces: spaces, selectedSpaceID: selectedSpaceID, onSelectSpace: onSelectSpace)
    }
}

@MainActor
final class RadiusImportPreviewControl: NSButton {
    var paint: ((CGRect, Bool) -> Void)?
    var actionHandler: (() -> Void)?
    private var tracking: NSTrackingArea?
    private var hovered = false
    private let hoverSurface = NSView()
    var hoverColor = NSColor.clear
    var radius: CGFloat = 12
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { isEnabled }
    override init(frame: NSRect) {
        super.init(frame: frame)
        title = ""; isBordered = false; wantsLayer = true
        (cell as? NSButtonCell)?.highlightsBy = []
        hoverSurface.wantsLayer = true
        hoverSurface.frame = bounds; hoverSurface.autoresizingMask = [.width, .height]
        addSubview(hoverSurface)
        target = self; action = #selector(activate)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard isEnabled, super.hitTest(point) != nil else { return nil }
        return self
    }
    @objc private func activate() { actionHandler?() }
    override func draw(_ dirtyRect: NSRect) {
        paint?(bounds, hovered || isHighlighted)
        if identifier?.rawValue.hasPrefix("nux-space/") == true, window?.firstResponder === self {
            NSColor.labelColor.withAlphaComponent(0.35).setStroke()
            let ring = NSBezierPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6)
            ring.lineWidth = 1; ring.stroke()
        }
    }
    override func becomeFirstResponder() -> Bool { needsDisplay = true; return super.becomeFirstResponder() }
    override func resignFirstResponder() -> Bool { needsDisplay = true; return super.resignFirstResponder() }
    override func updateTrackingAreas() {
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: bounds, options: [.activeInKeyWindow, .mouseEnteredAndExited, .inVisibleRect], owner: self)
        tracking = area; addTrackingArea(area); super.updateTrackingAreas()
    }
    override func mouseEntered(with event: NSEvent) { hovered = true; refreshHover() }
    override func mouseExited(with event: NSEvent) { hovered = false; refreshHover() }
    private func refreshHover() {
        CATransaction.begin()
        CATransaction.setAnimationDuration(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1000)
        hoverSurface.layer?.cornerRadius = radius
        hoverSurface.layer?.backgroundColor = (hovered && isEnabled ? hoverColor : .clear).cgColor
        CATransaction.commit(); needsDisplay = true
    }
}

@MainActor
private final class RadiusImportPreviewLabel: RadiusNativeTabLabel {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

private struct RadiusImportTabEntry {
    let id: String
    let tab: ImportedTabPreview
}

@MainActor
final class RadiusImportSidebarView: NSView {
    private let metrics = RadiusNativeTabStyle.sidebarBrowser.metrics
    private let tokens = RadiusNativeTabAppearance.radiusDefaults
    private var spaces: [ImportPreviewSpaceIdentity] = []
    private var selectedSpaceID = ""
    private var onSelectSpace: ((String) -> Void)?
    private var spaceName = ""
    private var identity = ImportedSpaceAppearance(colorRGB: nil, icon: nil)
    private var contents = ImportedSpaceContents(previewItems: [], folderNames: [], openTabItems: [])
    private var openTabs = true
    private var groupedOpenTabs = false
    private var maximumOpenTabs = 2
    private var selectedOpenTabIndex = 0
    private var dark = false
    private var selected: String?
    private var renderedSize: NSSize?
    private var expanded: Set<String> = []
    private let groupRasterizer = RadiusNativeGroupFaviconRasterizer()
    private var swipeDistance: CGFloat = 0
    private var swipeCommitted = false
    private var lastSwipeEvent: TimeInterval = 0
    private var pinnedEntries: [RadiusImportTabEntry] {
        contents.previewItems.prefix(9).enumerated().map { .init(id: "pin/\($0.offset)", tab: $0.element) }
    }
    private var openEntries: [RadiusImportTabEntry] {
        guard openTabs else { return [] }
        return contents.openTabItems.prefix(maximumOpenTabs).enumerated().map { .init(id: "open/\($0.offset)", tab: $0.element) }
    }
    private func groupEntries(_ index: Int) -> [RadiusImportTabEntry] {
        contents.previewItems.dropFirst(index * 3).prefix(3).enumerated().map {
            .init(id: "group/\(index)/\($0.offset)", tab: $0.element)
        }
    }
    private var activeTab: ImportedTabPreview? {
        let entries = pinnedEntries + openEntries + contents.folderNames.indices.flatMap { groupEntries($0) }
        return entries.first { $0.id == selected }?.tab
    }
    override var isFlipped: Bool { true }
    init() {
        super.init(frame: .zero); wantsLayer = true
        setAccessibilityElement(false)
    }
    required init?(coder: NSCoder) { fatalError() }
    // Match RadiusNativeSpaceButton.drawIcon: center measured emoji text,
    // not a left-aligned fixed text box, on the same center as its plate.
    @objc(spaceEmojiFrameForString:inBounds:)
    func spaceEmojiFrame(_ value: String, in bounds: CGRect) -> CGRect {
        let size = (value as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 15)])
        return CGRect(x: bounds.midX-size.width/2, y: bounds.midY-size.height/2,
            width: size.width, height: size.height)
    }
    @objc(spaceSelectionFrameInBounds:)
    func spaceSelectionFrame(in bounds: CGRect) -> CGRect {
        let side = min(24, bounds.width-2)
        return CGRect(x: bounds.midX-side/2, y: bounds.midY-12, width: side, height: 24)
    }
    func configure(name: String, appearance: ImportedSpaceAppearance, contents: ImportedSpaceContents, openTabs: Bool, dark: Bool, spaces: [ImportPreviewSpaceIdentity], selectedSpaceID: String, groupedOpenTabs: Bool = false, maximumOpenTabs: Int = 2, selectedOpenTabIndex: Int = 0, onSelectSpace: @escaping (String) -> Void) {
        self.onSelectSpace = onSelectSpace
        guard spaces != self.spaces || selectedSpaceID != self.selectedSpaceID || name != spaceName || appearance != identity || contents != self.contents || openTabs != self.openTabs || groupedOpenTabs != self.groupedOpenTabs || maximumOpenTabs != self.maximumOpenTabs || selectedOpenTabIndex != self.selectedOpenTabIndex || dark != self.dark else { return }
        if selectedSpaceID != self.selectedSpaceID { expanded.removeAll() }
        self.spaces = spaces; self.selectedSpaceID = selectedSpaceID
        spaceName = name; identity = appearance; self.contents = contents
        self.openTabs = openTabs; self.groupedOpenTabs = groupedOpenTabs; self.dark = dark
        self.maximumOpenTabs = max(0, maximumOpenTabs); self.selectedOpenTabIndex = max(0, selectedOpenTabIndex)
        selected = openTabs && !contents.openTabItems.isEmpty ? "open/\(min(self.selectedOpenTabIndex, contents.openTabItems.count - 1))" : nil
        self.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        rebuild()
    }
    override func layout() {
        super.layout()
        // Child scroll/clip views invalidate layout while settling. Replacing
        // them on every pass loops indefinitely and can discard a control
        // between mouse-down and mouse-up. Data changes rebuild explicitly;
        // a layout-only pass rebuilds only when our geometry actually changes.
        if renderedSize != bounds.size { rebuild() }
    }
    override func scrollWheel(with event: NSEvent) {
        if event.phase.contains(.began) || event.timestamp-lastSwipeEvent > 0.3 {
            swipeDistance = 0; swipeCommitted = false
        }
        lastSwipeEvent = event.timestamp
        guard event.momentumPhase.isEmpty else { return }
        guard abs(event.scrollingDeltaX) > abs(event.scrollingDeltaY) else {
            super.scrollWheel(with: event); return
        }
        if !swipeCommitted {
            swipeDistance += event.scrollingDeltaX * (event.hasPreciseScrollingDeltas ? 1 : 10)
            if abs(swipeDistance) >= 40 {
                selectAdjacentSpace(swipeDistance < 0 ? 1 : -1)
                swipeCommitted = true
            }
        }
        if event.phase.contains(.ended) || event.phase.contains(.cancelled) {
            swipeDistance = 0; swipeCommitted = false
        }
    }
    override func swipe(with event: NSEvent) { selectAdjacentSpace(event.deltaX < 0 ? 1 : -1) }
    private func selectAdjacentSpace(_ offset: Int) {
        guard let index = spaces.firstIndex(where: { $0.id == selectedSpaceID }),
              spaces.indices.contains(index + offset) else { return }
        onSelectSpace?(spaces[index + offset].id)
    }
    private func rebuild() {
        guard bounds.width > 0 else { return }
        renderedSize = bounds.size
        let previousScroll = subviews.compactMap { $0 as? NSScrollView }.first?.contentView.bounds.origin ?? .zero
        subviews.forEach { $0.removeFromSuperview() }
        // The containing browser window owns the one continuous glass/tint
        // surface. Sidebar chrome stays transparent at the page seam.
        // Browser header: 88pt, traffic lights and navigation over a 36pt field.
        // The browser uses AppKit traffic lights at 23pt center spacing.
        for (index, kind) in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].enumerated() {
            guard let button = NSWindow.standardWindowButton(kind, for: [.titled, .closable, .miniaturizable, .resizable]) else { continue }
            button.frame.origin = CGPoint(x: 16 + CGFloat(index)*23, y: 26-button.frame.height/2)
            button.target = self; button.action = #selector(previewWindowControl)
            button.toolTip = "Window control preview"
            addSubview(button)
        }
        let active = activeTab
        let navigation = RadiusNativeNavigationControlsView(frame: CGRect(x: 82, y: 12,
            width: max(0, bounds.width-metrics.normalRightInset-82), height: RadiusNativeNavigationChromeGeometry.buttonSize))
        navigation.sidebarLayout = true
        navigation.update(activeTab: active.map { RadiusNativeTab(tabId: 1, title: $0.title,
            url: "https://" + $0.domain, active: true) }, sidebarCollapsed: false, dark: dark,
            accessibilityScope: "import-preview")
        addSubview(navigation)
        navigation.layoutSubtreeIfNeeded()
        let address = CGRect(x: metrics.normalLeftInset, y: 46, width: bounds.width-metrics.normalLeftInset-metrics.normalRightInset, height: 36)
        let addressGlass = RadiusNativeGlassEffectView(frame: address, placement: .overlay, cornerRadius: 12)
        addressGlass.updateControlAppearance(dark: dark); addSubview(addressGlass)
        label(active?.domain ?? "Search or enter URL", frame: address.insetBy(dx: 12, dy: 0).insetBy(dx: 0, dy: 9), size: 13, color: tokens.secondaryText(dark: dark).nsColor, rightReserve: 42)
        let site = control(CGRect(x: address.maxX-30, y: address.midY-12, width: 24, height: 24), label: "Site settings (preview)")
        site.paint = { [weak self] rect, _ in self?.glyph(.addressSettings, in: rect.insetBy(dx: 4, dy: 4)) }
        var y = metrics.sidebarHeaderHeight + metrics.pinnedSectionTopInset
        let pins = pinnedEntries
        let availableWidth = bounds.width-metrics.normalLeftInset-metrics.normalRightInset
        // Same wrapping/rounding contract as RadiusTabLayout's pinned section.
        let columns = max(1, min(pins.count, Int(floor((availableWidth+metrics.pinnedTileSpacing)/(metrics.pinnedTileMinimumWidth+metrics.pinnedTileSpacing)))))
        let width = max(metrics.pinnedTileMinimumWidth, ((availableWidth-Double(columns-1)*metrics.pinnedTileSpacing)/Double(columns)).rounded())
        for (index, entry) in pins.enumerated() {
            let tab = entry.tab
            let rect = CGRect(x: metrics.normalLeftInset + Double(index % columns)*(width+metrics.pinnedTileSpacing), y: y+Double(index / columns)*(metrics.pinnedTileHeight+metrics.pinnedTileSpacing), width: width, height: metrics.pinnedTileHeight)
            let button = control(rect, label: tab.title)
            button.actionHandler = { [weak self] in self?.selected = entry.id; self?.rebuild() }
            button.paint = { [weak self] rect, hovered in
                guard let self else { return }
                let paint = RadiusNativePinnedTabPaint.resolve(dark: self.dark, hovered: hovered)
                paint.fill.nsColor.setFill(); NSBezierPath(roundedRect: rect, xRadius: self.metrics.pinnedTileCornerRadius, yRadius: self.metrics.pinnedTileCornerRadius).fill()
                let icon = RadiusTabChromeLayoutEngine.layout(bounds: rect, variant: .pinned).iconFrame
                self.favicon(tab, in: icon, active: self.selected == entry.id)
            }
        }
        let pinRows = ceil(Double(pins.count)/Double(columns))
        y += pinRows*metrics.pinnedTileHeight+max(0, pinRows-1)*metrics.pinnedTileSpacing+metrics.pinnedSectionBottomInset
        // Projects is collapsed: imported browser folders remain tab groups.
        let projects = control(CGRect(x: 8, y: y, width: bounds.width-10, height: metrics.projectsHeaderHeight), label: "Projects (preview)")
        projects.paint = { [weak self] rect, _ in
            guard let self else { return }
            self.symbol("chevron.right", in: CGRect(x: 3, y: 10, width: 8, height: 10))
        }
        label("Projects", frame: CGRect(x: 25, y: y+6, width: bounds.width-60, height: 18), size: 13, color: tokens.secondaryText(dark: dark).nsColor)
        y += metrics.projectsHeaderHeight
        let divider = NSView(frame: CGRect(x: 8, y: y+3, width: bounds.width-10, height: 1))
        divider.wantsLayer = true; divider.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(dark ? 0.16 : 0.10).cgColor; addSubview(divider)
        y += metrics.projectsBoundaryHeight
        label("Tabs", frame: CGRect(x: 14, y: y+6, width: 65, height: 18), size: 13, color: tokens.secondaryText(dark: dark).nsColor)
        label("↓ Clear", frame: CGRect(x: bounds.width-66, y: y+6, width: 60, height: 18), size: 13, color: tokens.secondaryText(dark: dark).nsColor)
        y += metrics.tabsHeaderHeight
        let new = control(rowFrame(y), label: "New Tab (preview)")
        new.paint = { [weak self] rect, _ in self?.symbol("plus", in: CGRect(x: 8, y: 8, width: 18, height: 18)) }
        label("New Tab", frame: rowFrame(y).offsetBy(dx: 34, dy: 0), size: 13, color: tokens.mutedText(dark: dark).nsColor, rightReserve: 34)
        y += metrics.rowHeight+metrics.rowSpacing
        for (groupIndex, folder) in contents.folderNames.enumerated() {
            let groupID = "group/\(groupIndex)"
            let isExpanded = expanded.contains(groupID)
            let members = groupEntries(groupIndex)
            let visibleMembers = isExpanded ? members : members.filter { $0.id == selected }
            let headerFrame = CGRect(x: metrics.normalLeftInset, y: y,
                width: bounds.width-metrics.normalLeftInset-metrics.groupHeaderRightInset,
                height: metrics.groupHeaderHeight)
            let surfaceHeight = metrics.groupHeaderHeight + (visibleMembers.isEmpty ? 0 :
                Double(visibleMembers.count)*(metrics.rowHeight+metrics.rowSpacing)+metrics.groupBackgroundBottomPadding)
            let surface = RadiusNativeGroupSurfaceView(frame: CGRect(x: headerFrame.minX, y: y,
                width: headerFrame.width, height: surfaceHeight))
            surface.configure(dark: dark, appearance: tokens, cornerRadius: metrics.rowCornerRadius)
            addSubview(surface)
            let toggle = { [weak self] in
                guard let self else { return }
                if !self.expanded.insert(groupID).inserted { self.expanded.remove(groupID) }
                self.rebuild()
            }
            let row = control(headerFrame, label: folder + " tab group")
            row.hoverColor = .clear
            row.actionHandler = toggle
            row.setAccessibilityExpanded(isExpanded)
            let header = RadiusNativeGroupHeaderView(rasterizer: groupRasterizer)
            header.frame = headerFrame
            header.apply(.init(group: .init(id: groupID, name: folder, tabIds: Array(members.indices)),
                collapsed: !isExpanded, preview: .init(sources: members.map {
                    $0.tab.faviconData.map { "data:image/png;base64," + $0.base64EncodedString() } ?? ""
                }, totalCount: members.count)), dark: dark, rowFocused: false, dragging: false,
                draggingFromThisGroup: false, reducedMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                appearance: tokens, metrics: metrics)
            header.onCommand = { command in
                if command == .toggleCollapsed { toggle() }
            }
            addSubview(header)
            y += metrics.groupHeaderHeight+metrics.rowSpacing
            for tab in visibleMembers {
                tabRow(tab, y: y, grouped: true); y += metrics.rowHeight+metrics.rowSpacing
            }
            if !visibleMembers.isEmpty { y += metrics.groupSpacerHeight+metrics.rowSpacing }
        }
        if openTabs {
            for tab in openEntries {
                tabRow(tab, y: y, grouped: groupedOpenTabs); y += metrics.rowHeight+metrics.rowSpacing
            }
        }
        // Match the browser's independently scrolling tab region and fixed footer.
        let scroll = RadiusImportPreviewScrollView(frame: CGRect(x: 0, y: metrics.sidebarHeaderHeight,
            width: bounds.width, height: max(0, bounds.height-metrics.sidebarHeaderHeight-44)))
        scroll.onHorizontalScroll = { [weak self] in self?.scrollWheel(with: $0) }
        scroll.drawsBackground = false; scroll.hasVerticalScroller = false
        scroll.borderType = .noBorder; scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets = NSEdgeInsets()
        scroll.scrollerStyle = .overlay; scroll.horizontalScrollElasticity = .none
        let document = RadiusImportFlippedView(frame: CGRect(x: 0, y: 0, width: bounds.width,
            height: max(scroll.bounds.height, y-metrics.sidebarHeaderHeight+8)))
        for view in subviews.filter({ $0.frame.minY >= metrics.sidebarHeaderHeight }) {
            view.removeFromSuperview(); view.frame.origin.y -= metrics.sidebarHeaderHeight
            document.addSubview(view)
        }
        scroll.documentView = document; addSubview(scroll)
        scroll.contentView.scroll(to: previousScroll); scroll.reflectScrolledClipView(scroll.contentView)
        // Space identity lives in the real browser's bottom switcher, not a card header.
        let footerY = bounds.height-40
        let footerWidth = max(0, bounds.width-80)
        let targetWidth: CGFloat = 28
        let totalWidth = CGFloat(spaces.count)*targetWidth
        let footerScroll = RadiusImportPreviewScrollView(frame: CGRect(x: 40, y: footerY, width: footerWidth, height: 32))
        footerScroll.onHorizontalScroll = { [weak self] in self?.scrollWheel(with: $0) }
        footerScroll.drawsBackground = false; footerScroll.borderType = .noBorder
        footerScroll.hasHorizontalScroller = false; footerScroll.hasVerticalScroller = false
        footerScroll.automaticallyAdjustsContentInsets = false
        let footerContent = RadiusImportFlippedView(frame: CGRect(x: 0, y: 0, width: max(footerWidth, totalWidth), height: 32))
        let leading = max(0, (footerWidth-totalWidth)/2)
        for (index, space) in spaces.enumerated() {
            let isSelected = space.id == selectedSpaceID
            let button = control(CGRect(x: leading+CGFloat(index)*targetWidth, y: 0, width: targetWidth, height: 32), label: space.name + " Space")
            button.radius = 6
            button.identifier = .init("nux-space/" + space.id)
            button.toolTip = space.name
            button.setAccessibilityRole(.radioButton)
            button.setAccessibilityValue(isSelected ? 1 : 0)
            button.actionHandler = { [weak self] in self?.onSelectSpace?(space.id) }
            button.paint = { [weak self] rect, _ in
                guard let self else { return }
                let rgb = space.appearance.colorRGB ?? 0x808080
                let color = NSColor(srgbRed: Double((rgb >> 16) & 255)/255,
                    green: Double((rgb >> 8) & 255)/255, blue: Double(rgb & 255)/255, alpha: 1)
                if isSelected && space.appearance.icon != nil {
                    color.withAlphaComponent(0.20).setFill()
                    NSBezierPath(roundedRect: self.spaceSelectionFrame(in: rect), xRadius: 6, yRadius: 6).fill()
                }
                switch space.appearance.icon {
                case .emoji(let value):
                    (value as NSString).draw(at: self.spaceEmojiFrame(value, in: rect).origin,
                        withAttributes: [.font: NSFont.systemFont(ofSize: 15)])
                case .symbol(let value): self.symbol(value, in: CGRect(x: 6, y: 8, width: 16, height: 16))
                case .image(let data): NSImage(data: data)?.draw(in: CGRect(x: 6, y: 8, width: 16, height: 16))
                case nil:
                    let diameter: CGFloat = isSelected ? 8 : 6
                    color.withAlphaComponent(isSelected ? 1 : 0.65).setFill()
                    NSBezierPath(ovalIn: CGRect(x: rect.midX-diameter/2, y: rect.midY-diameter/2, width: diameter, height: diameter)).fill()
                }
            }
            button.removeFromSuperview(); footerContent.addSubview(button)
        }
        footerScroll.documentView = footerContent; addSubview(footerScroll)
        if let index = spaces.firstIndex(where: { $0.id == selectedSpaceID }), totalWidth > footerWidth {
            footerScroll.contentView.scroll(to: CGPoint(x: min(totalWidth-footerWidth, max(0, CGFloat(index)*targetWidth-(footerWidth-targetWidth)/2)), y: 0))
        }
        let plus = control(CGRect(x: bounds.width-36, y: footerY, width: 28, height: 32), label: "Create Space (preview)")
        plus.paint = { [weak self] rect, _ in self?.symbol("plus", in: rect.insetBy(dx: 8, dy: 10)) }
    }
    // These belong to the illustrative browser, never to the wizard window.
    @objc private func previewWindowControl() {}

    private func rowFrame(_ y: Double) -> CGRect {
        CGRect(x: metrics.normalLeftInset, y: y, width: bounds.width-metrics.normalLeftInset-metrics.normalRightInset, height: metrics.rowHeight)
    }
    private func tabRow(_ entry: RadiusImportTabEntry, y: Double, grouped: Bool = false) {
        let tab = entry.tab
        var frame = rowFrame(y)
        if grouped { frame.origin.x = metrics.groupedLeftInset; frame.size.width = bounds.width-frame.minX-metrics.groupedRightInset }
        if selected == entry.id {
            let surface = RadiusNativeTabSelectionSurface(frame: frame)
            surface.configure(selected: true, dark: dark, cornerRadius: metrics.rowCornerRadius, appearance: tokens, style: .selectedTab)
            addSubview(surface)
        }
        let geometry = RadiusTabChromeLayoutEngine.layout(bounds: CGRect(origin: .zero, size: frame.size), variant: grouped ? .grouped : .normal)
        let button = control(frame, label: tab.title)
        button.setAccessibilityIdentifier("import-preview.tab.\(entry.id)")
        button.setAccessibilityValue(selected == entry.id ? "Selected" : "Not selected")
        button.toolTip = tab.domain
        button.actionHandler = { [weak self] in self?.selected = entry.id; self?.rebuild() }
        button.paint = { [weak self] rect, hover in
            guard let self else { return }
            self.favicon(tab, in: geometry.iconFrame, active: self.selected == entry.id)
            if hover { self.glyph(.sidebarClose, in: geometry.closeFrame.insetBy(dx: 4, dy: 4)) }
        }
        label(tab.title, frame: geometry.titleFrame.offsetBy(dx: frame.minX, dy: frame.minY), size: tokens.tabTitleFontSize, color: tokens.inactiveText(dark: dark).nsColor, rightReserve: tokens.closeControlSize)
    }
    @discardableResult private func control(_ frame: CGRect, label: String) -> RadiusImportPreviewControl {
        let button = RadiusImportPreviewControl(frame: frame)
        button.hoverColor = tokens.hoverSurface(dark: dark).nsColor
        button.setAccessibilityLabel(label); addSubview(button); return button
    }
    private func label(_ text: String, frame: CGRect, size: Double, color: NSColor, weight: NSFont.Weight = .regular, rightReserve: Double = 0) {
        let label = RadiusImportPreviewLabel(frame: CGRect(x: frame.minX, y: frame.minY, width: max(0, frame.width-rightReserve), height: min(frame.height, metrics.rowHeight)))
        label.stringValue = text; label.font = .systemFont(ofSize: size, weight: weight)
        label.textColor = color; label.lineBreakMode = .byTruncatingTail
        label.setAccessibilityElement(false); addSubview(label)
    }
    private func favicon(_ item: ImportedTabPreview, in rect: CGRect, active: Bool = false) {
        let style = RadiusNativeFaviconFallbackResolver.resolve(active: active, dark: dark, containerSize: rect.width)
        if let data = item.faviconData, let image = NSImage(data: data) {
            NSGraphicsContext.saveGraphicsState()
            NSBezierPath(roundedRect: rect, xRadius: style.cornerRadius, yRadius: style.cornerRadius).addClip()
            image.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            NSGraphicsContext.restoreGraphicsState()
        } else {
            style.backgroundColor.nsColor.setFill()
            NSBezierPath(roundedRect: rect, xRadius: style.cornerRadius, yRadius: style.cornerRadius).fill()
            style.dotColor.nsColor.setFill()
            NSBezierPath(ovalIn: CGRect(x: rect.midX-style.dotDiameter/2, y: rect.midY-style.dotDiameter/2, width: style.dotDiameter, height: style.dotDiameter)).fill()
        }
    }
    private func symbol(_ name: String, in rect: CGRect) {
        let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(.init(paletteColors: [tokens.secondaryText(dark: dark).nsColor]))
        image?.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
    private func navigationGlyph(_ name: String, in rect: CGRect) {
        if let url = Bundle.main.url(forResource: name, withExtension: "svg", subdirectory: "BrowserChrome"), let image = NSImage(contentsOf: url) {
            image.isTemplate = true
            let rendered = NSImage(size: rect.size, flipped: true) { bounds in
                image.draw(in: bounds); self.tokens.secondaryText(dark: self.dark).nsColor.setFill()
                bounds.fill(using: .sourceAtop); return true
            }
            rendered.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        } else { symbol(name, in: rect) }
    }
    private func glyph(_ value: RadiusNativeTabChromeGlyph, in rect: CGRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState(); context.translateBy(x: rect.minX, y: rect.minY)
        context.scaleBy(x: rect.width/value.viewBox, y: rect.height/value.viewBox)
        context.addPath(value.path()); context.setFillColor(tokens.secondaryText(dark: dark).nsColor.cgColor)
        if value.filled { context.fillPath() } else { context.setStrokeColor(tokens.secondaryText(dark: dark).nsColor.cgColor); context.setLineWidth(1.8); context.strokePath() }
        context.restoreGState()
    }
}

private final class RadiusImportFlippedView: NSView { override var isFlipped: Bool { true } }

@MainActor
private final class RadiusImportPreviewScrollView: NSScrollView {
    var onHorizontalScroll: ((NSEvent) -> Void)?
    override func scrollWheel(with event: NSEvent) {
        if abs(event.scrollingDeltaX) > abs(event.scrollingDeltaY) || !event.momentumPhase.isEmpty && event.scrollingDeltaX != 0 {
            onHorizontalScroll?(event)
        } else { super.scrollWheel(with: event) }
    }
}
