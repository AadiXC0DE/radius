/* eslint-disable @typescript-eslint/no-require-imports -- Electron-owned CommonJS test entry point. */
/* global require, process, setTimeout */
const { app, BrowserWindow, screen, nativeImage } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const output = process.env.RADIUS_PINNED_OUTPUT
app.setPath('userData', join(output, 'fresh-profile'))
const addon = require(join(output, 'native_browser_shell_bridge.node'))
const { probe } = require(join(output, 'controls.node'))
const fixture = JSON.parse(readFileSync(process.env.RADIUS_PINNED_FIXTURE, 'utf8'))
const settle = () => new Promise(resolve => setTimeout(resolve, 160))
const report = { samples: [], surfaces: [], personalDataAccessed: false, globalInputUsed: false }
function lightness(rgb) {
  const linear = rgb.map(value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  const y = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : 24389 / 27 * y
}

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  const win = new BrowserWindow({ show: false, frame: false, x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 650, height: 600, webPreferences: { nodeIntegration: false, contextIsolation: true } })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y &&
    bounds.x + bounds.width <= display.bounds.x + display.bounds.width && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<body style="background:%23292b30">Owned pinned corner test</body>')
  probe(win.getNativeWindowHandle(), 'seed-preferences', '330')
  const state = { ...fixture, shellId: 'owned-pinned-corners', revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
    sidebarWidth: 330, sidebarCollapsed: false, contentFullscreen: false, dark: true,
    accentColor: '#8CB5DB', activeTabId: 99, tabs: [], spaces: [], tabGroups: [], tabSections: [],
    singlePaneLayout: { ...fixture.singlePaneLayout, enabled: false }, splitPaneToolbars: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null } }
  assert(addon.showNativeBrowserShell(state.shellId, win.getNativeWindowHandle(), JSON.stringify(state), () => {}, () => {}))
  win.showInactive()
  assert.equal(win.isFocused(), false, 'The pixel fixture must not activate over the user')
  const publish = () => {
    state.revision++; state.nativeLayoutRevision++
    assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
  }
  for (const count of [1, 3]) { for (const dark of [false, true]) {
    state.dark = dark
    state.tabs = [...Array.from({ length: count }, (_, index) => ({ ...fixture.tabs[0], agentControlId: undefined, tabId: index + 1,
      title: `Pinned ${index + 1}`, active: false, pinned: true, audible: false, favicons: [] })),
    { ...fixture.tabs[0], agentControlId: undefined, tabId: 99, title: 'Selected normal tab', active: true, pinned: false, audible: false, favicons: [] }]
    // Exercise deselection on reused rows as well as their initial fill.
    state.tabs[0].active = true; state.tabs.at(-1).active = false; state.activeTabId = 1
    publish(); await settle()
    state.tabs[0].active = false; state.tabs.at(-1).active = true; state.activeTabId = 99
    publish(); await settle()
    for (const hovered of [false, true]) {
      for (let index = 1; index <= count; index++) probe(win.getNativeWindowHandle(), hovered ? 'hover' : 'leave', `radius.native-shell.tab.${index}`)
      await settle()
      const geometry = JSON.parse(probe(win.getNativeWindowHandle(), 'geometry', ''))
      const path = join(output, `pinned-${count}-${dark ? 'dark' : 'light'}-${hovered ? 'hover' : 'idle'}.png`)
      execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(geometry.windowID), path])
      const image = nativeImage.createFromPath(path), size = image.getSize(), bitmap = image.toBitmap()
      const scale = size.width / bounds.width
      const pixel = (x, y) => {
        const offset = (Math.floor(y) * size.width + Math.floor(x)) * 4
        const [b, g, r] = bitmap.subarray(offset, offset + 4)
        return [r, g, b]
      }
      for (let index = 1; index <= count; index++) {
        const row = JSON.parse(probe(win.getNativeWindowHandle(), 'inspect', `radius.native-shell.tab.${index}`))
        assert(row && !row.hidden)
        const x = Math.round(row.x * scale), y = Math.round((bounds.height - row.y - row.height) * scale)
        const w = Math.round(row.width * scale), h = Math.round(row.height * scale)
        const fill = pixel(x + w / 4, y + h / 2)
        const backdrop = pixel(x - 3 * scale, y + h / 2)
        const lightnessDifference = lightness(fill) - lightness(backdrop)
        // This is deliberately a non-key window. Synthetic enter events must
        // not claim the real pointer; actual hover paint is exercised by the
        // native row tests through its pointer reconciliation entry point.
        report.surfaces.push({ count, dark, hoverRequested: hovered, index, fill, backdrop, lightnessDifference })
        assert(dark ? lightnessDifference > 2 : lightnessDifference < -2,
          `Neutral pinned fill must separate from the sidebar: ${JSON.stringify(report.surfaces.at(-1))}`)
        for (const [dx, dy, outsideX, outsideY] of [[0, 0, -2, -2], [w - 1, 0, w + 1, -2],
          [0, h - 1, -2, h + 1], [w - 1, h - 1, w + 1, h + 1]]) {
          const corner = pixel(x + dx, y + dy), background = pixel(x + outsideX, y + outsideY)
          const delta = Math.max(...corner.map((c, channel) => Math.abs(c - background[channel])))
          report.samples.push({ count, dark, hovered, index, dx, dy, corner, background, delta, clean: delta <= 3 })
        }
        if (count === 1 && dark && !hovered) writeFileSync(join(output, 'pinned-preview.png'),
          image.crop({ x: x - 8, y: y - 8, width: w + 16, height: h + 16 }).toPNG())
      }
    }
  } }
  addon.hideNativeBrowserShell(state.shellId); win.destroy()
  report.passed = report.samples.every(s => s.clean)
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}).catch(error => { report.error = error.stack; writeFileSync(join(output, 'result.json'), JSON.stringify(report)); app.exit(1) })
