import AppKit

/// A drawn explanation of the system dialog, not an authentication surface.
/// There are deliberately no controls, field editors, actions or input handlers.
@MainActor
@objc(RadiusNuxKeychainPromptView)
public final class RadiusNuxKeychainPromptView: NSView {
    private let backdrop = NSView()
    private let colorWash = CAGradientLayer()
    private let material = NSVisualEffectView()
    private let artwork = RadiusNuxKeychainPromptArtwork()

    public override var isFlipped: Bool { true }
    public override var acceptsFirstResponder: Bool { false }
    public override var canBecomeKeyView: Bool { false }
    public override func hitTest(_ point: NSPoint) -> NSView? { nil }
    public override func accessibilityChildren() -> [Any]? { [] }

    public override init(frame: NSRect) {
        super.init(frame: frame)
        identifier = NSUserInterfaceItemIdentifier("nux-password-import-illustration")
        wantsLayer = true
        layer?.masksToBounds = false
        backdrop.wantsLayer = true
        backdrop.layer?.masksToBounds = false
        backdrop.layer?.shadowColor = NSColor.black.cgColor
        backdrop.layer?.shadowOpacity = 0.16
        backdrop.layer?.shadowRadius = 12
        backdrop.layer?.shadowOffset = NSSize(width: 0, height: -5)
        colorWash.colors = [
            NSColor(calibratedRed: 0.57, green: 0.78, blue: 0.94, alpha: 1).cgColor,
            NSColor(calibratedRed: 0.76, green: 0.70, blue: 0.93, alpha: 1).cgColor,
            NSColor(calibratedRed: 0.58, green: 0.86, blue: 0.80, alpha: 1).cgColor,
        ]
        colorWash.startPoint = CGPoint(x: 0, y: 0)
        colorWash.endPoint = CGPoint(x: 1, y: 1)
        backdrop.layer?.addSublayer(colorWash)
        addSubview(backdrop)
        material.material = .popover
        material.blendingMode = .withinWindow
        material.state = .active
        // Match the supplied light system prompt in either onboarding theme.
        material.appearance = NSAppearance(named: .aqua)
        material.wantsLayer = true
        material.layer?.masksToBounds = true
        addSubview(material)
        addSubview(artwork)
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel("Example macOS Keychain request for Chrome Safe Storage")
        setAccessibilityHelp("Illustration only. A cursor and magnifier highlight Allow. Enter your login keychain password only in the real macOS prompt. The app name may differ.")
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(accessibilityChanged),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        accessibilityChanged()
    }

    required init?(coder: NSCoder) { nil }

    @objc public var promptContentFrame: NSRect {
        // Leave room for the shadow inside the illustration's layout bounds.
        let width = min(604, max(0, bounds.width - 36))
        let height = width * 268 / 640
        return NSRect(x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width: width, height: height)
    }

    public override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        backdrop.frame = promptContentFrame
        colorWash.frame = backdrop.bounds
        colorWash.cornerRadius = promptContentFrame.width * 30 / 640
        backdrop.layer?.shadowPath = CGPath(roundedRect: backdrop.bounds,
            cornerWidth: colorWash.cornerRadius, cornerHeight: colorWash.cornerRadius, transform: nil)
        material.frame = promptContentFrame
        material.layer?.cornerRadius = promptContentFrame.width * 30 / 640
        artwork.frame = promptContentFrame
        CATransaction.commit()
        needsDisplay = true
    }

    public override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        needsLayout = true
    }

    @objc private func accessibilityChanged() {
        material.isHidden = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        backdrop.isHidden = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        artwork.needsDisplay = true
        needsDisplay = true
    }

    public override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    public override func draw(_ dirtyRect: NSRect) {
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.18)
        shadow.shadowBlurRadius = 12
        shadow.shadowOffset = NSSize(width: 0, height: -5)
        shadow.set()
        NSColor(calibratedWhite: 0.7, alpha: 1).setFill()
        NSBezierPath(roundedRect: promptContentFrame,
                     xRadius: promptContentFrame.width * 30 / 640,
                     yRadius: promptContentFrame.width * 30 / 640).fill()
        NSGraphicsContext.restoreGraphicsState()
    }

    deinit { NSWorkspace.shared.notificationCenter.removeObserver(self) }
}

@MainActor
private final class RadiusNuxKeychainPromptArtwork: NSView {
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { false }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func accessibilityChildren() -> [Any]? { [] }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 0 else { return }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        let scale = bounds.width / 640
        let transform = NSAffineTransform()
        transform.scale(by: scale)
        transform.concat()
        drawPromptBase()

        // Static instructional loupe: enlarge the actual Allow geometry 1.5×.
        // This is drawing only, not a cursor change or an interactive control.
        let allow = NSRect(x: 494, y: 208, width: 116, height: 34)
        // Keep the complete circle inside the card and sample the button's
        // center, not the password well above it. The rim sits outside the crop.
        let lensFrame = NSRect(x: allow.midX - 50, y: 163, width: 100, height: 100)
        let lens = NSBezierPath(ovalIn: lensFrame)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.20)
        shadow.shadowBlurRadius = 6
        shadow.shadowOffset = NSSize(width: 0, height: -3)
        shadow.set()
        NSColor(calibratedRed: 0.83, green: 0.86, blue: 0.88, alpha: 1).setFill()
        lens.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(ovalIn: lensFrame.insetBy(dx: 1.5, dy: 1.5)).addClip()
        let zoom = NSAffineTransform()
        zoom.translateX(by: lensFrame.midX, yBy: lensFrame.midY)
        zoom.scale(by: 1.5)
        zoom.translateX(by: -allow.midX, yBy: -allow.midY)
        zoom.concat()
        // Render the identical prompt geometry through the lens; never paint a
        // second independently styled button or label.
        drawPromptBase()
        NSGraphicsContext.restoreGraphicsState()
        NSColor.white.setStroke()
        lens.lineWidth = 2.5
        lens.stroke()

        // Use the OS arrow's actual proportions and hotspot. Drawing its image
        // does not set the cursor, move the pointer or create an input target.
        let cursor = NSCursor.arrow
        let pointer = cursor.image
        let factor: CGFloat = 1.65
        let tip = NSPoint(x: 588, y: 227)
        let size = NSSize(width: pointer.size.width * factor, height: pointer.size.height * factor)
        pointer.draw(in: NSRect(x: tip.x - cursor.hotSpot.x * factor,
                                y: tip.y - cursor.hotSpot.y * factor,
                                width: size.width, height: size.height),
                     from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true,
                     hints: [.interpolation: NSImageInterpolation.high.rawValue])
    }

    private func drawPromptBase() {
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        let frame = NSRect(x: 0, y: 0, width: 640, height: 268)
        let outline = NSBezierPath(roundedRect: frame.insetBy(dx: 0.5, dy: 0.5), xRadius: 30, yRadius: 30)
        outline.addClip()
        let opaque = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        NSColor(calibratedWhite: 0.82, alpha: opaque ? 1 : 0.36).setFill()
        outline.fill()
        if !opaque {
            NSGradient(colors: [NSColor.white.withAlphaComponent(0.18), NSColor.white.withAlphaComponent(0)])?
                .draw(in: outline, angle: 90)
        }
        NSColor.black.withAlphaComponent(NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 0.65 : 0.16).setStroke()
        outline.lineWidth = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 2 : 1
        outline.stroke()

        func text(_ string: String, _ rect: NSRect, size: CGFloat, weight: NSFont.Weight = .regular,
                  color: NSColor = .black, centered: Bool = false) {
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = centered ? .center : .left
            paragraph.lineBreakMode = .byWordWrapping
            (string as NSString).draw(in: rect, withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: weight),
                .foregroundColor: color, .paragraphStyle: paragraph])
        }

        // Vector lock matches the reference's silver shackle and gold body,
        // independent of the installed OS's emoji artwork.
        let shackle = NSBezierPath(roundedRect: NSRect(x: 48, y: 34, width: 46, height: 65), xRadius: 23, yRadius: 23)
        NSColor(calibratedWhite: 0.56, alpha: 1).setStroke()
        shackle.lineWidth = 10
        shackle.stroke()
        NSColor(calibratedWhite: 0.9, alpha: 1).setStroke()
        shackle.lineWidth = 7
        shackle.stroke()
        let highlight = NSBezierPath(roundedRect: NSRect(x: 47, y: 32, width: 46, height: 65), xRadius: 23, yRadius: 23)
        NSColor.white.withAlphaComponent(0.65).setStroke()
        highlight.lineWidth = 2
        highlight.stroke()
        let lockBody = NSBezierPath(roundedRect: NSRect(x: 38, y: 69, width: 66, height: 50), xRadius: 3, yRadius: 3)
        NSGradient(colors: [NSColor(calibratedRed: 0.82, green: 0.55, blue: 0.02, alpha: 1),
                            NSColor(calibratedRed: 1, green: 0.82, blue: 0.22, alpha: 1),
                            NSColor(calibratedRed: 0.94, green: 0.7, blue: 0.06, alpha: 1)])?
            .draw(in: lockBody, angle: 0)
        for y in stride(from: 73, through: 116, by: 4) {
            NSColor.white.withAlphaComponent(0.13).setFill()
            NSRect(x: 40, y: CGFloat(y), width: 62, height: 0.7).fill()
        }
        let badge = NSBezierPath(roundedRect: NSRect(x: 76, y: 82, width: 35, height: 36), xRadius: 8, yRadius: 8)
        NSGradient(starting: NSColor(calibratedWhite: 0.2, alpha: 1), ending: .black)?.draw(in: badge, angle: 90)
        text("exec", NSRect(x: 78, y: 86, width: 31, height: 15), size: 8, weight: .bold,
             color: NSColor(calibratedRed: 0.3, green: 0.8, blue: 0.45, alpha: 1), centered: true)

        text("security wants to use your confidential\ninformation stored in “Chrome Safe Storage” in\nyour keychain.",
             NSRect(x: 142, y: 28, width: 476, height: 74), size: 18.5, weight: .semibold)
        text("To allow this, enter the “login” keychain password.",
             NSRect(x: 142, y: 112, width: 476, height: 24), size: 17)
        text("Password:", NSRect(x: 142, y: 151, width: 96, height: 26), size: 19)
        // A painted empty well—not NSSecureTextField, NSTextField or a focus target.
        NSColor.black.withAlphaComponent(0.055).setFill()
        NSBezierPath(roundedRect: NSRect(x: 245, y: 142, width: 365, height: 36), xRadius: 9, yRadius: 9).fill()

        for (label, rect) in [("Always Allow", NSRect(x: 142, y: 208, width: 151, height: 34)),
                              ("Deny", NSRect(x: 361, y: 208, width: 115, height: 34)),
                              ("Allow", NSRect(x: 494, y: 208, width: 116, height: 34))] {
            NSColor.black.withAlphaComponent(0.045).setFill()
            NSBezierPath(roundedRect: rect, xRadius: 9, yRadius: 9).fill()
            text(label, rect.insetBy(dx: 0, dy: 5), size: 19, centered: true)
        }
        NSColor.black.withAlphaComponent(0.045).setFill()
        NSBezierPath(ovalIn: NSRect(x: 31, y: 208, width: 32, height: 32)).fill()
        text("?", NSRect(x: 31, y: 211, width: 32, height: 29), size: 22, centered: true)
    }
}
