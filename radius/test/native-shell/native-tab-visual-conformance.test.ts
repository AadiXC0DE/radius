import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const fixturePath = resolve(
  import.meta.dirname,
  '../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/tab-visual-conformance.json',
)
const cssPath = resolve(import.meta.dirname, '../../src/renderer/shared/styles/browser-shell.css')

type Fixture = {
  version: number
  row: {
    height: number
    spacing: number
    cornerRadius: number
    horizontalPadding: number
    iconSize: number
    groupedIconSize: number
    iconTitleGap: number
    closeControlSize: number
    trailingControlRightInset: number
    titleFontSize: number
    titleFontWeight: number
  }
  motion: {
    rowDurationMilliseconds: number
    fastDurationMilliseconds: number
    collapseDurationMilliseconds: number
  }
  interaction: {
    activeCloseVisibleAtRest: boolean
    closeVisibleOnHover: boolean
    closeVisibleWhileLoading: boolean
  }
}

function rule(css: string, selector: string, containing?: string): string {
  let cursor = 0
  while (cursor < css.length) {
    const start = css.indexOf(`${selector} {`, cursor)
    assert.notEqual(start, -1, `missing CSS rule ${selector}`)
    const end = css.indexOf('\n}', start)
    assert.notEqual(end, -1, `unterminated CSS rule ${selector}`)
    const value = css.slice(start, end + 2)
    if (!containing || value.includes(containing)) return value
    cursor = end + 2
  }
  assert.fail(`missing CSS rule ${selector} containing ${containing}`)
}

test('HTML and native tabs independently implement the visual parity fixture', () => {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture
  const css = readFileSync(cssPath, 'utf8')
  const tabRule = rule(css, '.tabs-sidebar__tab', 'display: flex')
  const activeRule = rule(css, ".tabs-sidebar__tab[data-active='true']", 'background: #ffffff')
  const darkSidebarRule = rule(css, ':root.dark .tabs-sidebar', '--tabs-sidebar-active-shadow')
  const titleRule = rule(css, '.tabs-sidebar__title', 'font-size:')
  const closeRule = rule(css, '.tabs-sidebar__close', 'visibility: hidden')
  const trailingRule = rule(css, '.tabs-sidebar__trailing-status', 'right: 6px')

  assert.equal(fixture.version, 2)
  assert.match(css, new RegExp(`--sidebar-row-height:\\s*${fixture.row.height}px`))
  assert.match(css, new RegExp(`--sidebar-row-gap:\\s*${fixture.row.spacing}px`))
  assert.match(css, new RegExp(`--sidebar-group-radius:\\s*${fixture.row.cornerRadius}px`))
  assert.match(css, new RegExp(`--sidebar-motion-row-duration:\\s*${fixture.motion.rowDurationMilliseconds}ms`))
  assert.match(css, /--sidebar-motion-fast-duration:\s*var\(--sidebar-interaction-duration\)/)
  assert.match(css, /--sidebar-interaction-duration:\s*var\(--interaction-duration\)/)
  assert.match(css, new RegExp(`--interaction-duration:\\s*${fixture.motion.fastDurationMilliseconds}ms`))
  assert.match(css, new RegExp(`--sidebar-motion-collapse-duration:\\s*${fixture.motion.collapseDurationMilliseconds}ms`))

  assert.match(tabRule, new RegExp(`gap:\\s*${fixture.row.iconTitleGap}px`))
  assert.match(tabRule, new RegExp(`padding:\\s*0 ${fixture.row.horizontalPadding}px`))
  assert.match(titleRule, new RegExp(`font-size:\\s*${fixture.row.titleFontSize}px`))
  assert.equal(fixture.row.titleFontWeight, 400)
  assert.doesNotMatch(tabRule, /font-weight:/)
  assert.doesNotMatch(titleRule, /font-weight:/)
  assert.match(closeRule, new RegExp(`width:\\s*${fixture.row.closeControlSize}px`))
  assert.match(closeRule, new RegExp(`height:\\s*${fixture.row.closeControlSize}px`))
  assert.match(trailingRule, new RegExp(`right:\\s*${fixture.row.trailingControlRightInset}px`))
  assert.match(activeRule, /background:\s*#ffffff/)
  assert.match(activeRule, /0 1px 1px rgba\(15, 23, 42, 0\.06\)/)
  assert.match(activeRule, /0 2px 5px rgba\(15, 23, 42, 0\.05\)/)
  assert.match(darkSidebarRule, /0 1px 3px rgba\(255, 255, 255, 0\.18\)/)
  assert.match(darkSidebarRule, /0 8px 18px rgba\(255, 255, 255, 0\.1\)/)

  assert.equal(fixture.interaction.activeCloseVisibleAtRest, false)
  assert.equal(fixture.interaction.closeVisibleOnHover, true)
  assert.equal(fixture.interaction.closeVisibleWhileLoading, true)
  assert.match(closeRule, /opacity:\s*0/)
  assert.match(closeRule, /visibility:\s*hidden/)
  assert.match(css, /tabs-sidebar__tab:hover[\s\S]*?tabs-sidebar__close[\s\S]*?opacity:\s*1/)
})
