/* eslint-disable @typescript-eslint/no-require-imports -- Electron-owned CommonJS test entry point. */
/* global require, process, setTimeout */
const { app, BrowserWindow, screen, nativeImage } = require('electron')
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const output = process.env.RADIUS_FOLDER_OUTPUT
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'fresh-profile'))
const addon = require(process.env.RADIUS_FOLDER_ADDON)
const { probe } = require(process.env.RADIUS_FOLDER_PROBE)
const fixture = JSON.parse(readFileSync(process.env.RADIUS_FOLDER_FIXTURE, 'utf8'))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { samples: [], faviconSamples: [], personalDataAccessed: false, globalInputUsed: false }
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  const win = new BrowserWindow({ show: false, frame: false, x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 600, height: 720, webPreferences: { nodeIntegration: false, contextIsolation: true } })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y &&
    bounds.x + bounds.width <= display.bounds.x + display.bounds.width && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<body style="background:%23292b30">Owned folder test</body>')
  probe(win.getNativeWindowHandle(), 'seed-preferences', '280')
  const state = { ...fixture, shellId: 'owned-folder', revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
    sidebarWidth: 280, sidebarCollapsed: false, contentFullscreen: false, dark: true,
    accentColor: '#8F84DA', activeTabId: null, tabs: [], spaces: [],
    tabGroups: [{ id: 'project', name: 'Filled project folder', tabIds: [], collapsed: false, projectId: 'owned', workspaceKind: 'folder' }],
    tabSections: [{ ...fixture.tabSections[0], id: 'owned', title: 'Owned test', groupIds: ['project'], collapsed: false }],
    singlePaneLayout: { ...fixture.singlePaneLayout, enabled: false }, splitPaneToolbars: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null } }
  assert(addon.showNativeBrowserShell(state.shellId, win.getNativeWindowHandle(), JSON.stringify(state), () => {}, () => {}))
  win.showInactive()
  for (const dark of [false, true]) { for (const collapsed of [false, true]) {
    state.dark = dark;
    state.tabGroups[0].collapsed = collapsed; state.revision++
    assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
    await sleep(140)
    const folder = JSON.parse(probe(win.getNativeWindowHandle(), 'inspect', 'radius.project-folder-icon'))
    assert(folder && !folder.hidden)
    const geometry = JSON.parse(probe(win.getNativeWindowHandle(), 'geometry', ''))
    const path = join(output, `folder-${dark ? 'dark' : 'light'}-${collapsed ? 'closed' : 'open'}.png`)
    execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(geometry.windowID), path])
    const image = nativeImage.createFromPath(path)
    const scale = image.getSize().width / bounds.width
    const x = Math.floor((folder.x + folder.width / 2) * scale)
    // Probe uses AppKit window-content coordinates, bottom-left origin.
    const y = Math.floor((bounds.height - (folder.y + folder.height * 0.35)) * scale)
    const rgba = image.toBitmap(), index = (y * image.getSize().width + x) * 4
    const [b, g, r, a] = rgba.subarray(index, index + 4)
    const bottom = fraction => {
      const px = Math.floor((folder.x + folder.width * fraction) * scale)
      const top = Math.floor((bounds.height - folder.y - folder.height) * scale)
      for (let py = Math.floor((bounds.height - folder.y) * scale) - 1; py >= top; py--) {
        const offset = (py * image.getSize().width + px) * 4
        if (rgba[offset] - rgba[offset + 2] > 64 && rgba[offset + 1] > 140) return py
      }
      throw new Error('Expected filled folder body at both sample columns')
    }
    const bottomSlope = bottom(0.75) - bottom(0.25)
    const frontTop = fraction => {
      const px = Math.floor((folder.x + folder.width * fraction) * scale)
      const top = Math.floor((bounds.height - folder.y - folder.height) * scale)
      for (let py = top; py < (bounds.height - folder.y) * scale; py++) {
        const offset = (py * image.getSize().width + px) * 4
        // Sample the opaque front material, excluding the rim and back panel.
        if (Math.abs(rgba[offset] - 241) <= 2 && Math.abs(rgba[offset + 1] - 200) <= 2 &&
          Math.abs(rgba[offset + 2] - 100) <= 2) return py
      }
      throw new Error('Expected opaque blue front panel')
    }
    const frontTopSlope = frontTop(0.75) - frontTop(0.25)
    const orientationCorrect = Math.abs(bottomSlope) <= 1 && Math.abs(frontTopSlope) <= 1
    report.samples.push({ dark, collapsed, folder, x, y, rgba: [r, g, b, a], filled: b - r > 64 && g > 140,
      bottomSlope, frontTopSlope, orientationCorrect })
  }
  }
  // Sources come through the real TypeScript file metadata + native-snapshot
  // projector, not SVGs invented by this harness. Reuse rows across themes,
  // selection and 16/18/20pt split/normal/pinned layouts.
  const examples = JSON.parse(readFileSync(join(output, 'tab-icons.json'), 'utf8'))
  const names = ['config.toml', 'main.py', 'App.tsx', 'main.ts', 'README.md', 'run.sh', 'data.json', 'file.xyz']
  state.tabGroups = []; state.tabSections = []
  for (const mode of ['normal', 'split', 'pinned']) { for (const dark of [false, true]) {
    state.dark = dark; state.revision++; state.nativeLayoutRevision++
    state.tabs = names.map((name, index) => ({ ...fixture.tabs[0], tabId: 101 + index, title: name,
      url: `radius://files/?path=${encodeURIComponent('/owned/' + name)}`, active: index === 0,
      pinned: mode === 'pinned', audible: false,
      favicons: [examples.find(e => e.name === name)[dark ? 'darkSource' : 'lightSource']] }))
    state.activeTabId = 101
    const slots = mode === 'split' ? [0, 2, 4, 6].map(index => ({ id: `slot-${index}`, root: {
      kind: 'split', id: `split-${index}`, axis: 'horizontal', sizes: [0.5, 0.5], children: [0, 1].map(offset => ({
        kind: 'leaf', id: `cell-${index + offset}`, tabId: 101 + index + offset,
      })),
    } })) : []
    state.splitLayout = { slots, activeSlotId: slots[0]?.id ?? null, focusedCellId: slots.length ? 'cell-0' : null }
    assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
    await sleep(140)
    const geometry = JSON.parse(probe(win.getNativeWindowHandle(), 'geometry', ''))
    const path = join(output, `favicons-${dark ? 'dark' : 'light'}-${mode}.png`)
    execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(geometry.windowID), path])
    const image = nativeImage.createFromPath(path), size = image.getSize(), bitmap = image.toBitmap()
    const scale = size.width / bounds.width
    const pixel = (x, y) => {
      const offset = (Math.floor(y) * size.width + Math.floor(x)) * 4
      const [b, g, r, a] = bitmap.subarray(offset, offset + 4)
      return [r, g, b, a]
    }
    for (const [index, name] of names.entries()) {
      const icon = JSON.parse(probe(win.getNativeWindowHandle(), 'favicon', `radius.native-shell.tab.${101 + index}`))
      assert(icon && !icon.hidden, `${mode}/${name}: missing actual favicon view`)
      const logicalSide = mode === 'split' ? 16 : mode === 'pinned' ? 20 : 18
      assert.equal(icon.height, logicalSide)
      // A pinned icon's centered frame is integralized inside an odd-width
      // grid cell. Its NSImage remains square/aspect-fit within that frame.
      assert(icon.width >= logicalSide && icon.width <= logicalSide + 1)
      const x = (icon.x + (icon.width - logicalSide) / 2) * scale
      const y = (bounds.height - icon.y - icon.height) * scale
      const side = logicalSide * scale
      const plate = pixel(x + side * 0.08, y + side * 0.5)
      const expected = dark ? [56, 59, 67] : [241, 243, 245]
      const filled = expected.every((channel, i) => Math.abs(channel - plate[i]) < 24)
      let inkPixels = 0
      for (let py = Math.ceil(y + side * 0.125); py < y + side * 0.875; py++) {
        for (let px = Math.ceil(x + side * 0.125); px < x + side * 0.875; px++) {
          const rgb = pixel(px, py)
          const brightness = (rgb[0] + rgb[1] + rgb[2]) / 3
          if (dark ? brightness > 130 : brightness < 170) inkPixels++
        }
      }
      report.faviconSamples.push({ mode, dark, name, icon, plate, filled, inkPixels,
        readable: inkPixels >= 8 * scale * scale })
    }
    writeFileSync(join(output, `sidebar-${dark ? 'dark' : 'light'}-${mode}.png`),
      image.crop({ x: 0, y: 0, width: Math.round(280 * scale), height: size.height }).toPNG())
  } }
  addon.hideNativeBrowserShell(state.shellId)
  win.destroy()
  report.passed = report.samples.every(s => s.filled && s.orientationCorrect) && report.faviconSamples.every(s => s.filled && s.readable)
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}).catch(error => { report.error = error.stack; writeFileSync(join(output, 'result.json'), JSON.stringify(report)); app.exit(1) })
