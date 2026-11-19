import AppKit

/// Reference: the macOS column-view Allow Access sheet supplied on 2026-11-18.
/// This is an illustration, never a file chooser. Names are deliberately generic;
/// only the real NSOpenPanel requests permission or reads the user's folders.
@MainActor
@objc(RadiusNuxFolderAccessPromptView)
public final class RadiusNuxFolderAccessPromptView: NSView {
    public override var isFlipped: Bool { true }
    public override var acceptsFirstResponder: Bool { false }
    public override var canBecomeKeyView: Bool { false }
    public override func hitTest(_ point: NSPoint) -> NSView? { nil }
    public override func accessibilityChildren() -> [Any]? { [] }

    public override init(frame: NSRect) {
        super.init(frame: frame)
        identifier = NSUserInterfaceItemIdentifier("nux-chrome-folder-access-illustration")
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel("Example macOS folder access dialog, with Chrome selected and Allow Access highlighted")
        setAccessibilityHelp("Illustration only. Choose Allow Access in the real macOS dialog. No password is requested in this step.")
    }
    required init?(coder: NSCoder) { nil }

    @objc public var promptContentFrame: NSRect {
        let width = min(790, max(0, bounds.width - 36), max(0, bounds.height - 36) * 790 / 402)
        return NSRect(x: (bounds.width - width) / 2, y: (bounds.height - width * 402 / 790) / 2,
                      width: width, height: width * 402 / 790)
    }

    public override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        needsDisplay = true
    }

    public override func draw(_ dirtyRect: NSRect) {
        let frame = promptContentFrame
        guard frame.width > 0 else { return }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        // The supplied system sheet is light even over a dark onboarding page.
        NSAppearance(named: .aqua)?.performAsCurrentDrawingAppearance {
            let transform = NSAffineTransform()
            transform.translateX(by: frame.minX, yBy: frame.minY)
            transform.scale(by: frame.width / 790)
            transform.concat()
            self.drawSheet()
        }
    }

    private func drawSheet() {
        let card = NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: 790, height: 402), xRadius: 13, yRadius: 13)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.23)
        shadow.shadowBlurRadius = 16
        shadow.shadowOffset = NSSize(width: 0, height: -6)
        shadow.set()
        NSColor.white.setFill(); card.fill()
        NSGraphicsContext.restoreGraphicsState()
        card.addClip()
        NSColor(calibratedWhite: 0.94, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: 134, height: 402).fill()

        text("Select ‘Allow Access’ to let Radius securely access your Google Chrome data.",
             NSRect(x: 151, y: 11, width: 617, height: 20), size: 12, weight: .semibold)
        rounded(NSRect(x: 151, y: 42, width: 48, height: 22), color: gray(0.95), radius: 5)
        symbol("chevron.left", NSRect(x: 157, y: 47, width: 10, height: 12), color: gray(0.72))
        symbol("chevron.right", NSRect(x: 180, y: 47, width: 10, height: 12), color: gray(0.72))
        rounded(NSRect(x: 209, y: 42, width: 47, height: 22), color: gray(0.95), radius: 5)
        symbol("rectangle.split.3x1", NSRect(x: 216, y: 46, width: 19, height: 14))
        symbol("chevron.down", NSRect(x: 242, y: 50, width: 7, height: 5))
        rounded(NSRect(x: 262, y: 42, width: 40, height: 22), color: gray(0.95), radius: 5)
        symbol("square.grid.3x3", NSRect(x: 270, y: 47, width: 14, height: 13))
        rounded(NSRect(x: 359, y: 42, width: 207, height: 22), color: gray(0.95), radius: 5)
        folder(NSRect(x: 369, y: 47, width: 13, height: 11))
        text("Chrome", NSRect(x: 388, y: 45, width: 154, height: 18), size: 12)
        symbol("chevron.up.chevron.down", NSRect(x: 550, y: 48, width: 7, height: 10))
        rounded(NSRect(x: 597, y: 40, width: 177, height: 25), color: .white, radius: 7)
        gray(0.9).setStroke()
        NSBezierPath(roundedRect: NSRect(x: 597, y: 40, width: 177, height: 25), xRadius: 7, yRadius: 7).stroke()
        symbol("magnifyingglass", NSRect(x: 606, y: 47, width: 12, height: 12), color: gray(0.55))
        text("Search", NSRect(x: 622, y: 44, width: 140, height: 19), size: 12, color: gray(0.55))

        sidebar("clock", "Recents", 15)
        sidebar("person.2", "Shared", 45)
        text("Favorites", NSRect(x: 14, y: 83, width: 110, height: 16), size: 10, weight: .semibold, color: gray(0.55))
        sidebar("app.badge", "Applications", 100)
        sidebar("desktopcomputer", "Desktop", 130)
        sidebar("doc", "Documents", 160)
        sidebar("arrow.down.circle", "Downloads", 190)
        text("Locations", NSRect(x: 14, y: 226, width: 110, height: 16), size: 10, weight: .semibold, color: gray(0.55))
        sidebar("icloud", "iCloud Drive", 245, blue: false)
        rounded(NSRect(x: 8, y: 268, width: 118, height: 29), color: gray(0.86), radius: 7)
        sidebar("house", "Home", 275, blue: false)
        sidebar("network", "Network", 305, blue: false)
        text("Tags", NSRect(x: 14, y: 342, width: 110, height: 16), size: 10, weight: .semibold, color: gray(0.55))
        for (index, label) in ["Red", "Orange"].enumerated() {
            (index == 0 ? NSColor.systemRed : .systemOrange).setFill()
            NSBezierPath(ovalIn: NSRect(x: 21, y: 364 + CGFloat(index) * 27, width: 11, height: 11)).fill()
            text(label, NSRect(x: 42, y: 360 + CGFloat(index) * 27, width: 86, height: 18), size: 12)
        }

        gray(0.91).setFill()
        NSRect(x: 134, y: 80, width: 656, height: 1).fill()
        for x: CGFloat in [352, 572] { NSRect(x: x, y: 80, width: 1, height: 264).fill() }
        // Keep the column hierarchy and selected ancestor rows from the reference.
        // Generic names avoid shipping the contributor's personal directory listing.
        for (index, names) in [
            ["Projects", "Documents", "Downloads", "Pictures", "Public"],
            ["Spotlight", "StatusKit", "Suggestions", "Translation", "Trial", "WebKit", "Caches", "Fonts", "Preferences", "Services"],
            ["Contacts", "Containers", "Dictionary", "Documents", "FaceTime", "FileProvider", "Fonts", "Game Center", "Help", "Utilities"],
        ].enumerated() {
            let x = 143 + CGFloat(index) * 220
            text("Folders", NSRect(x: x + 8, y: 89, width: 195, height: 17), size: 10, weight: .semibold, color: gray(0.56))
            for (row, name) in names.enumerated() { folderRow(name, x: x, y: 115 + CGFloat(row) * 21) }
            if index == 0 {
                text("2025", NSRect(x: x + 8, y: 222, width: 195, height: 17), size: 10, weight: .semibold, color: gray(0.56))
                for (row, name) in ["Desktop", "Documents", "Downloads"].enumerated() {
                    folderRow(name, x: x, y: 264 + CGFloat(row) * 21)
                }
            }
            let selected = ["Library", "Application Support", "Google"][index]
            rounded(NSRect(x: x, y: 325, width: 211, height: 20), color: gray(0.85), radius: 6)
            folderRow(selected, x: x, y: 327)
        }
        gray(0.91).setFill(); NSRect(x: 134, y: 344, width: 656, height: 1).fill()
        rounded(NSRect(x: 571, y: 363, width: 97, height: 23), color: gray(0.94), radius: 6)
        text("Cancel", NSRect(x: 571, y: 366, width: 97, height: 19), size: 12, centered: true)
        rounded(NSRect(x: 676, y: 363, width: 97, height: 23), color: NSColor(calibratedRed: 0, green: 0.46, blue: 1, alpha: 1), radius: 6)
        text("Allow Access", NSRect(x: 676, y: 366, width: 97, height: 19), size: 12, weight: .semibold, color: .white, centered: true)
        gray(NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 0.4 : 0.75).setStroke()
        card.lineWidth = 0.6; card.stroke()
    }

    private func gray(_ value: CGFloat) -> NSColor { NSColor(calibratedWhite: value, alpha: 1) }
    private func rounded(_ rect: NSRect, color: NSColor, radius: CGFloat) {
        color.setFill(); NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
    }
    private func text(_ value: String, _ rect: NSRect, size: CGFloat, weight: NSFont.Weight = .regular,
                      color: NSColor = .black, centered: Bool = false) {
        let style = NSMutableParagraphStyle()
        style.alignment = centered ? .center : .left
        style.lineBreakMode = .byTruncatingTail
        (value as NSString).draw(in: rect, withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: weight),
            .foregroundColor: color, .paragraphStyle: style])
    }
    private func symbol(_ name: String, _ rect: NSRect, color: NSColor = .darkGray) {
        let config = NSImage.SymbolConfiguration(paletteColors: [color])
        NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config)?
            .draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
    private func folder(_ rect: NSRect) {
        symbol("folder.fill", rect, color: NSColor(calibratedRed: 0.30, green: 0.73, blue: 0.91, alpha: 1))
    }
    private func folderRow(_ name: String, x: CGFloat, y: CGFloat) {
        folder(NSRect(x: x + 5, y: y + 2, width: 13, height: 11))
        text(name, NSRect(x: x + 24, y: y - 1, width: 169, height: 18), size: 12)
        symbol("chevron.right", NSRect(x: x + 199, y: y + 4, width: 5, height: 7), color: gray(0.72))
    }
    private func sidebar(_ icon: String, _ label: String, _ y: CGFloat, blue: Bool = true) {
        symbol(icon, NSRect(x: 19, y: y, width: 17, height: 17), color: blue ? .systemBlue : gray(0.52))
        text(label, NSRect(x: 42, y: y + 1, width: 89, height: 20), size: 12, weight: .medium)
    }
}
