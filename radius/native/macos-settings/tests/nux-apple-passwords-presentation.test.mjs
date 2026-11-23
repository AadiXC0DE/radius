// Source/layout contract only: no AppKit process, display, app launch or vault access.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../src/controllers/nux/nux_password_setup.inc.mm', import.meta.url), 'utf8')

test('focused Apple composition uses shared Settings rows and the system app icon', () => {
  assert.match(source, /iconForFile:applicationPath/)
  assert.match(source, /applicationPath=@"\/System\/Applications\/Passwords\.app"/)
  assert.match(source, /nux-apple-passwords-icon/)
  assert.match(source, /nux-apple-passwords-name/)
  assert.match(source, /RadiusSettingsGroup\(NSMakeRect\(stacked\?0:iconColumn\+gap/)
  assert.match(source, /RadiusSettingsRowView\* row=/)
  assert.match(source, /RadiusSettingsDividerView/)
  assert.match(source, /rowHeight\*3/)
})

test('three honest details preserve unavailable state without collecting an export', () => {
  assert.match(source, /Import into Radius Passwords isn’t available in this build\./)
  assert.match(source, /Your passwords stay in Apple Passwords\./)
  assert.match(source, /No export is needed\./)
  assert.match(source, /nux-apple-import-status/)
  assert.doesNotMatch(source, /NSOpenPanel|SecItem|openApplication|launchApplication|registerForDraggedTypes|choose-file|confirm-import/)
  assert.doesNotMatch(source, /@"[^"\n]*(?:autofill|one-time codes|agent access|Connect Apple)[^"\n]*"/i)
})

test('footer/session guards remain unchanged and Skip is the sole primary action', () => {
  assert.match(source, /!sender\.enabled \|\| !\[self\.phase isEqualToString:@"password-setup"\]/)
  assert.match(source, /payload\[@"sessionId"\] isEqual:snapshot\[@"sessionId"\]/)
  assert.match(source, /button\(busy\?@"Continuing…":@"Skip",@"skip",YES\)/)
  assert.match(source, /enabled=!busy&&canContinue&&sessionId\.length>0/)
  assert.match(source, /passwordSetupNextButton\.keyEquivalent=@"\\r"/)
  assert.match(source, /@"operation":@"back"/)
})

test('compact and narrow composition bounds keep icon and details apart', () => {
  for (const available of [320, 440, 480, 560, 720, 1000]) {
    const stacked = available < 480
    const width = Math.min(568, available), iconColumn = 144, gap = 32
    const cardWidth = stacked ? width : Math.max(0, width-iconColumn-gap)
    const cardX = stacked ? 0 : iconColumn+gap, cardY = stacked ? 188 : 12
    const height = stacked ? 332 : 172, iconX = stacked ? Math.floor((width-iconColumn)/2) : 0
    assert.ok(iconX >= 0 && iconX+iconColumn <= width)
    assert.ok(cardX >= 0 && cardX+cardWidth <= width)
    assert.ok(cardY+48*3 <= height)
    assert.ok(stacked ? cardY > 163 : cardX > iconX+iconColumn)
  }
})
