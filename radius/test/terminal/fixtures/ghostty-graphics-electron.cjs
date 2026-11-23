const { app, BrowserWindow, screen } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const dir = process.env.RADIUS_GRAPHICS_RUN_DIR
app.setPath('userData', join(dir, 'profile'))
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => String(d.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(display)
  assert.equal(display.bounds.x, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X))
  assert.equal(display.bounds.y, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y))
  const win = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20,
    width: 900, height: 660, webPreferences: { backgroundThrottling: false } })
  await win.loadFile(join(dir, 'page.html'))
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  win.showInactive()
  const result = await win.webContents.executeJavaScript('runGraphicsChecks()')
  assert.equal(result.scale, Number(process.env.CODEX_VIRTUAL_DISPLAY_SCALE_FACTOR))
  writeFileSync(join(dir, 'terminal.png'), Buffer.from(result.image.split(',')[1], 'base64'))
  delete result.image
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ passed: true, ...result }, null, 2))
  win.destroy(); app.exit(0)
}).catch(error => { writeFileSync(join(dir, 'failure.txt'), error.stack); app.exit(1) })
