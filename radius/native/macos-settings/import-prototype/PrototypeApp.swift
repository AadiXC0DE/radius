import AppKit
import SwiftUI

@main
@MainActor
enum PrototypeApp {
    static func main() {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.contains("--check") {
            // Native toolbar/window controls require the main AppKit run loop.
            // Checks stay headless and never open or activate a window.
            let app = NSApplication.shared
            app.setActivationPolicy(.prohibited)
            Task { await ImportFlowChecks.run(); exit(0) }
            app.run()
            return
        }
        func option(_ name: String) -> String? {
            guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
            return args[i + 1]
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let flow = ImportFlowManager()
        if let value = option("--outcome"), let result = StubOutcome(rawValue: value) { flow.outcome = result }
        flow.entryIsSettings = option("--entry") == "settings"
        let initialStage = option("--stage").flatMap(ImportStage.init(rawValue:)) ?? .welcome
        if let source = option("--source").flatMap(ImportSource.init(rawValue:)) { flow.loadScenario(source, stage: initialStage) }
        else { flow.stage = initialStage }
        if initialStage == .results { flow.seedResult(flow.outcome) }
        if initialStage == .progress { flow.start() }
        let delegate = PrototypeDelegate(flow: flow, theme: option("--theme") ?? "system", capture: option("--capture"))
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}

@MainActor
final class PrototypeDelegate: NSObject, NSApplicationDelegate {
    let flow: ImportFlowManager
    let theme: String
    let capture: String?
    var window: NSWindow?
    init(flow: ImportFlowManager, theme: String, capture: String?) { self.flow = flow; self.theme = theme; self.capture = capture }
    func applicationDidFinishLaunching(_ notification: Notification) {
        if let iconURL = Bundle.main.url(forResource: "RadiusIcon", withExtension: "png") { NSApp.applicationIconImage = NSImage(contentsOf: iconURL) }
        if theme != "system" { NSApp.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua) }
        installMenus()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 860, height: 740), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Radius Import Prototype"
        window.titlebarAppearsTransparent = true
        window.backgroundColor = .controlBackgroundColor
        window.minSize = NSSize(width: 740, height: 580)
        window.contentViewController = NSHostingController(rootView: ImportPrototypeView(flow: flow))
        window.setContentSize(NSSize(width: 860, height: 740))
        window.center(); window.makeKeyAndOrderFront(nil)
        self.window = window
        NSApp.activate(ignoringOtherApps: true)
        if let path = capture {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.captureView(path) }
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    private func installMenus() {
        let menu = NSMenu()
        let appItem = NSMenuItem(); let appMenu = NSMenu(); appItem.submenu = appMenu
        appMenu.addItem(withTitle: "Quit Radius Import Prototype", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(appItem)
        let editItem = NSMenuItem(); let edit = NSMenu(title: "Edit"); editItem.submenu = edit
        for (title, action, key) in [("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] { edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key) }
        menu.addItem(editItem)
        let windowItem = NSMenuItem(); let windowMenu = NSMenu(title: "Window"); windowItem.submenu = windowMenu
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        menu.addItem(windowItem)
        let previewItem = NSMenuItem(); let preview = NSMenu(title: "Preview"); previewItem.submenu = preview
        for name in ["System", "Light", "Dark"] {
            let item = NSMenuItem(title: name, action: #selector(changeAppearance(_:)), keyEquivalent: ""); item.target = self; preview.addItem(item)
        }
        menu.addItem(previewItem); NSApp.mainMenu = menu
    }
    @objc private func changeAppearance(_ sender: NSMenuItem) {
        NSApp.appearance = sender.title == "System" ? nil : NSAppearance(named: sender.title == "Dark" ? .darkAqua : .aqua)
    }
    private func captureView(_ path: String) {
        guard let view = window?.contentView, let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { fputs("Cannot capture native view\n", stderr); exit(1) }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        do {
            let url = URL(fileURLWithPath: path)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            guard let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
            try png.write(to: url)
            print("Captured native view: \(path)")
            NSApp.terminate(nil)
        } catch { fputs("Capture failed: \(error)\n", stderr); exit(1) }
    }
}
