#!/usr/bin/env python3
"""Reuse the existing native Settings tokens and encoded artwork, without Node/Electron."""
import base64
from pathlib import Path
import re
import shutil
import sys

native = Path(__file__).resolve().parent.parent
output = Path(sys.argv[1]).resolve()
resources = output / "Contents/Resources"
artwork = resources / "SettingsArtwork"
artwork.mkdir(parents=True, exist_ok=True)
encoded = (native / "src/ui/settings_icon_assets.generated.inc.mm").read_text()
assets = re.findall(r'@"([\w-]+)":\s*@"([A-Za-z0-9+/=]+)"', encoded)
if not assets:
    raise SystemExit("No Settings Miniatures found. Run node radius/scripts/build-settings-icons.mjs first.")
for name, data in assets:
    (artwork / (name + ".png")).write_bytes(base64.b64decode(data, validate=True))
shutil.copytree(native.parent.parent / "assets/settings/browser-import", resources / "BrowserArtwork", dirs_exist_ok=True)
shutil.copyfile(native.parent.parent / "assets/app-icons/default.png", resources / "RadiusIcon.png")

# Exact native browser toolbar artwork, extracted as data at build time.
shutil.copytree(Path(__file__).resolve().parent / "FixtureFavicons", resources / "FixtureFavicons", dirs_exist_ok=True)
chrome = resources / "BrowserChrome"
chrome.mkdir(parents=True, exist_ok=True)
browser_sources = native.parent / "macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs"
# Compile the original paint-only blank-page views without their engine planner.
blank_page = (browser_sources / "RadiusNativeBlankPage.swift").read_text()
blank_marker = "/// Content, not chrome:"
if blank_marker not in blank_page:
    raise SystemExit("Native blank-page view boundary changed; update extraction.")
(output.parent / "BrowserBlankPage.generated.swift").write_text(
    "// Generated from RadiusNativeBlankPage.swift; paint-only classes unchanged.\nimport AppKit\n" +
    blank_marker + blank_page.split(blank_marker, 1)[1])
# Standalone declarations needed by the unchanged native group views.
def declaration(filename, start, end):
    source = (browser_sources / filename).read_text()
    if start not in source or end not in source:
        raise SystemExit(f"Native group boundary changed in {filename}")
    return start + source.split(start, 1)[1].split(end, 1)[0]

# Share the browser's theme paint with the unchanged space-swipe compositor.
(output.parent / "BrowserBackdropTheme.generated.swift").write_text(
    "// Generated native window theme paint; declarations unchanged.\nimport AppKit\n" +
    declaration("RadiusNativeWindowBackdrop.swift", "struct RadiusNativeWindowGlassTheme:",
                "enum RadiusNativeWindowBackdropGeometry"))

models = declaration("RadiusTabModels.swift", "public struct RadiusNativeTabGroup:", "public struct RadiusNativeTabSection:")
commands = declaration("RadiusNativeShellProtocol.generated.swift", "public enum RadiusNativeGroupCommand:", "public enum RadiusNativeBookmarkBarCommand:")
pointer = (browser_sources / "RadiusNativeSidebarPointer.swift").read_text()
# The fixture has no engine space-page transitions; all other pointer behavior is shared.
engine_guard = "      if let page = current as? RadiusNativeSpacePageView,\n        !page.acceptsSpaceInput || page.transitionOwner != nil { return .zero }\n"
if engine_guard not in pointer:
    raise SystemExit("Native pointer boundary changed; update standalone adapter.")
pointer = pointer.replace(engine_guard, "")
control_paint = (browser_sources / "RadiusNativeTabChromeAppearance.swift").read_text()
control_paint = control_paint.replace("(kind == .group || kind == .groupToggle) ? 0.12\n        : RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000", "RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000")
keyboard = declaration("RadiusNativeBrowserShellController.swift", "enum RadiusNativeTabKeyboardInteraction {", "extension RadiusNativeRGBA {")
color_source = (browser_sources / "RadiusTabModels.swift").read_text()
color = "extension NSColor {" + color_source.split("extension NSColor {", 1)[1]
(output.parent / "BrowserGroups.generated.swift").write_text(
    "// Generated native group declarations and standalone pointer adapter.\nimport AppKit\n" + models + commands + pointer + control_paint + keyboard + color)
navigation = (browser_sources / "RadiusNativeNavigationChrome.swift").read_text()
# Reuse native navigation paint, layout and button states. Engine placement and
# download hosting are not needed in the fixture; native tooltips use AppKit.
glyphs = declaration("RadiusNativeNavigationChrome.swift", "@MainActor\nprivate enum RadiusNativeNavigationGlyphs", "struct RadiusNativeNavigationChromeGeometry")
geometry_source = navigation.split("struct RadiusNativeNavigationChromeGeometry", 1)[1]
geometry = "struct RadiusNativeNavigationChromeGeometry" + geometry_source.split("  static func frame(", 1)[0] + "}\n"
controls = declaration("RadiusNativeNavigationChrome.swift", "final class RadiusNativeNavigationButton:", "final class RadiusNativeSplitControlView:")
controls = controls.replace("RadiusNativeDownloadsControlView?", "NSView?").replace("RadiusNativeTooltip.install", "RadiusImportNavigationTooltip.install")
interactive = (browser_sources / "RadiusPointerDragGesture.swift").read_text().split("class RadiusNativeInteractiveView:", 1)[1]
interactive = "class RadiusNativeInteractiveView:" + interactive
native_tab = declaration("RadiusTabModels.swift", "public enum RadiusNativeTabFaviconStatus:", "public struct RadiusNativeTabGroup:")
url_theme = declaration("RadiusNativeURLBarChrome.swift", "struct RadiusNativeURLBarTheme:", "enum RadiusNativeURLBarActionKind:")
protocol_source = (browser_sources / "RadiusNativeShellProtocol.generated.swift").read_text()
nav_tokens = []
for token in ["navigationControlsHeight", "navigationControlsWidth"]:
    match = re.search(r"static let " + token + r": Double = ([\d.]+)", protocol_source)
    if not match:
        raise SystemExit(f"Missing native navigation token: {token}")
    nav_tokens.append(f"static let {token}: Double = {match[1]}")
(output.parent / "BrowserNavigation.generated.swift").write_text(
    "// Generated native navigation views with standalone host adapters.\nimport AppKit\n" +
    "enum RadiusNativeShellProtocol {\n" + "\n".join(nav_tokens) + "\n}\n" +
    "@MainActor enum RadiusImportNavigationTooltip { static func install(on view: NSView, title: String) { view.toolTip = title } }\n" +
    native_tab + url_theme + interactive + glyphs + geometry + controls)

nav_assets = re.findall(r'"([\w.]+)": ##"(<svg.*?</svg>)"##', navigation)
if len(nav_assets) != 5:
    raise SystemExit("Native navigation artwork changed; update extraction.")
for name, svg in nav_assets:
    (chrome / (name + ".svg")).write_text(svg)

design = (native / "src/ui/settings_design_system.inc.mm").read_text()
controls = (native / "src/ui/settings_controls.inc.mm").read_text()
drawing = (native / "src/common/drawing.inc.mm").read_text()
mapping = {
    "sidebarWidth": "RadiusSettingsSidebarWidth", "chromeHeight": "RadiusSettingsChromeHeight",
    "pageInset": "RadiusSettingsPageInset", "groupInset": "RadiusSettingsGroupInset",
    "groupRadius": "RadiusSettingsGroupRadius", "rowHeight": "RadiusSettingsRowHeight",
    "captionedRowHeight": "RadiusSettingsCaptionedRowHeight", "controlHeight": "RadiusSettingsControlHeight",
    "sectionGap": "RadiusSettingsSectionGap", "stackGap": "RadiusSettingsStackGap",
}
lines = ["// Generated from macos-settings/src. Do not edit.", "import Foundation", "enum SettingsTokens {"]
for name, source_name in mapping.items():
    match = re.search(r"\b" + source_name + r"\s*=\s*([\d.]+)", design + controls)
    if not match:
        raise SystemExit(f"Missing shared Settings token: {source_name}")
    lines.append(f"    static let {name}: CGFloat = {match[1]}")
card = drawing.split("static NSColor* SettingsCardBackgroundColorForView", 1)[1].split("\n}", 1)[0]
colors = re.findall(r"HexColor\((0x[0-9A-Fa-f]+)\)", card)
if len(colors) != 2:
    raise SystemExit("Settings card colors changed; update the Swift style adapter.")
lines += [f"    static let groupDark = {colors[0]}", f"    static let groupLight = {colors[1]}"]
prominent = re.search(r"NSColor\* fill = (?:self\.)?prominent \? \(dark \? NSColor\.whiteColor : HexColor\((0x[0-9A-Fa-f]+)\)\)", controls)
if not prominent:
    raise SystemExit("Settings button colors changed; update the Swift style adapter.")
lines += [f"    static let prominentLight = {prominent[1]}", "}"]
(output.parent / "SettingsTokens.generated.swift").write_text("\n".join(lines) + "\n")
(output / "Contents/Info.plist").write_text('''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.radius.import-prototype</string>
<key>CFBundleName</key><string>Radius Import Prototype</string>
<key>CFBundleExecutable</key><string>RadiusImportPrototype</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
''')
print(f"Reused {len(assets)} Settings artwork variants and {len(mapping)} shared layout tokens.")
