import AppKit

/// A passive frost layer over the mounted tutorial browser. Keep the text
/// outside the material so the browser softens while the title stays sharp.
@MainActor
@objc(RadiusNuxTutorialGlassView)
final class RadiusNuxTutorialGlassView: NSView {
    private let glass = RadiusNativeGlassEffectView(placement: .overlay, cornerRadius: 14,
        preferLiquidGlass: false)
    private let title = NSTextField(wrappingLabelWithString: "")
    private let subtitle = NSTextField(wrappingLabelWithString: "")
    private var headingFont = NSFont.systemFont(ofSize: 48, weight: .medium)
    private var titleText = ""
    private var shortcutRange = NSRange(location: NSNotFound, length: 0)
    private var shortcutImage: NSImage?
    private var lesson: RadiusNuxLessonArtwork?
    private var leadingArtwork: NSImage?

    override init(frame: NSRect) {
        super.init(frame: frame)
        identifier = NSUserInterfaceItemIdentifier("nux-tutorial-glass")
        for label in [title, subtitle] {
            label.alignment = .center
            label.isSelectable = false
        }
        title.textColor = .labelColor
        subtitle.font = .systemFont(ofSize: 16)
        subtitle.textColor = .secondaryLabelColor
        addSubview(glass)
        addSubview(title)
        addSubview(subtitle)
    }

    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    @objc(setTitleText:subtitleText:shortcutRange:shortcutImage:accessibilityTitle:)
    func setCopy(title titleText: String, subtitle subtitleText: String,
        shortcutRange: NSRange, shortcutImage: NSImage?, accessibilityTitle: String) {
        self.titleText = titleText
        self.shortcutRange = shortcutRange
        self.shortcutImage = shortcutImage
        title.setAccessibilityLabel(accessibilityTitle)
        subtitle.stringValue = subtitleText
        needsLayout = true
    }

    @objc(setTutorialHeadingFont:subtitleFont:)
    func setTypography(heading: NSFont, subtitleFont: NSFont) {
        headingFont = heading
        subtitle.font = subtitleFont
        needsLayout = true
    }

    @objc(setShortcutImage:)
    func replaceShortcutImage(_ image: NSImage?) {
        shortcutImage = image
        needsLayout = true
    }

    @objc(setLessonArtwork:)
    func setArtwork(_ name: String?) {
        let newLesson = name.flatMap(RadiusNuxLessonArtwork.init(rawValue:))
        guard lesson != newLesson else { return }
        lesson = newLesson
        leadingArtwork = newLesson?.image
        needsLayout = true
    }

    override func layout() {
        super.layout()
        glass.frame = bounds
        let width = max(0, min(760, bounds.width - 48))
        let size = min(headingFont.pointSize, max(30, width * 0.075))
        let font = NSFontManager.shared.convert(headingFont, toSize: size)
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.lineBreakMode = .byWordWrapping
        let displayTitle = lesson == .terminal
            ? titleText.replacingOccurrences(of: "next to your tabs", with: "next\u{00A0}to\u{00A0}your\u{00A0}tabs")
            : titleText
        let copy = NSMutableAttributedString(string: displayTitle)
        let isSearch = lesson == .search
        if lesson == .spaces {
            let breakIndex = (displayTitle as NSString).range(of: " with spaces", options: .backwards).location
            if breakIndex != NSNotFound {
                copy.replaceCharacters(in: NSRange(location: breakIndex, length: 1), with: "\n")
            }
        }
        if let image = isSearch ? RadiusNuxLessonArtwork.browserIcons : (leadingArtwork ?? shortcutImage),
            isSearch || leadingArtwork != nil || shortcutRange.location != NSNotFound {
            let attachment = NSTextAttachment()
            attachment.image = image
            let aspect = image.size.width / image.size.height
            let height = min(font.pointSize * 1.40, max(0, width - 12) / aspect)
            let baseline = (font.capHeight - height) / 2
            attachment.bounds = NSRect(x: 0, y: baseline, width: height * aspect, height: height)
            let inlineImage = NSAttributedString(attachment: attachment)
            if isSearch {
                copy.append(NSAttributedString(string: "\u{00A0}"))
                copy.append(inlineImage)
            } else if leadingArtwork != nil {
                copy.insert(NSAttributedString(string: "\u{00A0}"), at: 0)
                copy.insert(inlineImage, at: 0)
            } else {
                copy.replaceCharacters(in: shortcutRange, with: inlineImage)
            }
        }
        if isSearch {
            let separator = (copy.string as NSString).range(of: ", ")
            if separator.location != NSNotFound {
                copy.replaceCharacters(in: separator, with: ",\n")
            }
        }
        copy.addAttributes([.font: font, .foregroundColor: NSColor.labelColor, .paragraphStyle: paragraph],
            range: NSRange(location: 0, length: copy.length))
        if lesson == .terminal {
            centerTerminalHeading(copy, within: width, font: font, paragraph: paragraph)
        }
        title.attributedStringValue = copy
        let available = NSRect(x: 0, y: 0, width: width, height: bounds.height)
        let titleHeight = ceil(title.cell?.cellSize(forBounds: available).height ?? 0)
        let subtitleHeight = ceil(subtitle.cell?.cellSize(forBounds: available).height ?? 0)
        let gap: CGFloat = 10
        let top = (bounds.height - titleHeight - gap - subtitleHeight) / 2
        let left = (bounds.width - width) / 2
        title.frame = NSRect(x: left, y: top, width: width, height: titleHeight)
        subtitle.frame = NSRect(x: left, y: top + titleHeight + gap, width: width, height: subtitleHeight)
    }

    private func centerTerminalHeading(_ copy: NSMutableAttributedString, within width: CGFloat, font: NSFont,
        paragraph: NSMutableParagraphStyle) {
        guard copy.length > 0,
              let icon = copy.attribute(.attachment, at: 0, effectiveRange: nil) as? NSTextAttachment
        else { return }

        let spaceWidth = (" " as NSString).size(withAttributes: [.font: font]).width
        let balance = icon.bounds.width + spaceWidth
        let availableWidth = max(0, width - 8) // Leave room for the text cell's inset.
        var firstLine = NSRange(location: 0, length: copy.length)
        if copy.size().width + balance > availableWidth {
            let wrap = (copy.string as NSString).range(of: " next\u{00A0}to\u{00A0}your\u{00A0}tabs")
            if wrap.location != NSNotFound {
                copy.replaceCharacters(in: NSRange(location: wrap.location, length: 1), with: "\n")
                firstLine.length = wrap.location + 1
            }
        }

        let lineWidth = copy.attributedSubstring(from: firstLine).size().width
        let centered = NSMutableParagraphStyle()
        centered.setParagraphStyle(paragraph)
        centered.tailIndent = -min(balance, max(0, availableWidth - lineWidth))
        copy.addAttribute(.paragraphStyle, value: centered, range: firstLine)
    }
}

@MainActor
private enum RadiusNuxLessonArtwork: String {
    case search, folder, terminal, spaces

    var image: NSImage? {
        switch self {
        case .folder: return Self.projectFolder
        case .terminal: return RadiusNativeBlankPageArtworkView.terminalIcon(tilt: -12)
        case .search: return nil // The app icons sit inline with the heading.
        case .spaces:
            return NSImage(size: NSSize(width: 110, height: 92), flipped: true) { _ in
                Self.workspaceCard(center: CGPoint(x: 70, y: 37), tilt: 9, top: 0xa6a1ed, bottom: 0x56489e)
                Self.workspaceCard(center: CGPoint(x: 41, y: 54), tilt: -8, top: 0x83cbea, bottom: 0x3268a7)
                return true
            }
        }
    }

    private static let projectFolder: NSImage? = {
        guard let folder = RadiusNativeProjectFolderIcon.image(expanded: false) else { return nil }
        return NSImage(size: NSSize(width: 72, height: 72), flipped: true) { _ in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.saveGState()
            context.translateBy(x: 36, y: 36)
            context.rotate(by: -9 * .pi / 180)
            folder.draw(in: CGRect(x: -35, y: -35, width: 70, height: 70),
                from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            context.restoreGState()
            return true
        }
    }()

    private static func workspaceCard(center: CGPoint, tilt: CGFloat, top: UInt32, bottom: UInt32) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        defer { context.restoreGState() }
        context.translateBy(x: center.x, y: center.y)
        context.rotate(by: tilt * .pi / 180)
        face(CGRect(x: -33, y: -24, width: 66, height: 48), radius: 10,
            top: 0xf8fbfd, bottom: 0xaab7c4, rim: 0x8898a9)
        let screen = NSBezierPath(roundedRect: CGRect(x: -29, y: -20, width: 58, height: 38),
            xRadius: 6, yRadius: 6)
        NSGradient(starting: color(top), ending: color(bottom))?.draw(in: screen, angle: 65)
        color(0x283a50).withAlphaComponent(0.55).setStroke()
        screen.lineWidth = 0.8
        screen.stroke()
        let toolbarRule = NSBezierPath()
        toolbarRule.move(to: CGPoint(x: -28, y: -10))
        toolbarRule.line(to: CGPoint(x: 28, y: -10))
        NSColor.white.withAlphaComponent(0.38).setStroke()
        toolbarRule.lineWidth = 0.8
        toolbarRule.stroke()
        NSColor.white.withAlphaComponent(0.8).setFill()
        for x in [-23.0, -18.0, -13.0] {
            NSBezierPath(ovalIn: CGRect(x: x, y: -16, width: 2.5, height: 2.5)).fill()
        }
        NSColor.white.withAlphaComponent(0.24).setFill()
        NSBezierPath(roundedRect: CGRect(x: -24, y: -5, width: 12, height: 18),
            xRadius: 2.5, yRadius: 2.5).fill()
        NSBezierPath(roundedRect: CGRect(x: -8, y: -5, width: 31, height: 18),
            xRadius: 2.5, yRadius: 2.5).fill()
    }

    static let browserIcons: NSImage? = {
        let names = ["chrome", "safari", "arc"]
        let icons = names.compactMap { resource("BrowserArtwork/\($0)-logo.png") }
        guard icons.count == names.count else { return nil }
        return NSImage(size: NSSize(width: 128, height: 74), flipped: true) { _ in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            // Draw Safari last so it sits in front of the angled outer cards.
            let cards: [(icon: NSImage, x: CGFloat, y: CGFloat, tilt: CGFloat, tint: UInt32)] = [
                (icons[0], 30, 39, -13, 0xf4e8d4),
                (icons[2], 98, 39, 13, 0xf3e5ef),
                (icons[1], 64, 34, 0, 0xe4effa)
            ]
            for card in cards {
                context.saveGState()
                context.translateBy(x: card.x, y: card.y)
                context.rotate(by: card.tilt * .pi / 180)
                face(CGRect(x: -23, y: -23, width: 46, height: 46), radius: 9,
                    top: 0xffffff, bottom: card.tint, rim: 0xa7b1c2)
                // The original icon files have transparent padding.
                card.icon.draw(in: CGRect(x: -24, y: -24, width: 48, height: 48))
                context.restoreGState()
            }
            return true
        }
    }()

    private static func resource(_ path: String) -> NSImage? {
        guard let url = RadiusNuxPrototypeView.resourcesURL()?.appendingPathComponent(path) else { return nil }
        return NSImage(contentsOf: url)
    }

    private static func color(_ rgb: UInt32) -> NSColor {
        NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255,
            green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }

    private static func face(_ rect: CGRect, radius: CGFloat, top: UInt32, bottom: UInt32,
        rim: UInt32) {
        let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
        NSGraphicsContext.saveGraphicsState()
        let depth = NSShadow()
        depth.shadowColor = color(rim).withAlphaComponent(0.55)
        depth.shadowOffset = CGSize(width: 0, height: -4)
        depth.shadowBlurRadius = 7
        depth.set()
        color(rim).setFill()
        path.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSGradient(starting: color(top), ending: color(bottom))?.draw(in: path, angle: 90)
        color(rim).setStroke()
        path.lineWidth = 0.9
        path.stroke()
        NSColor.white.withAlphaComponent(0.46).setStroke()
        NSBezierPath(roundedRect: rect.insetBy(dx: 1.5, dy: 1.5),
            xRadius: radius - 1.5, yRadius: radius - 1.5).stroke()
    }
}
