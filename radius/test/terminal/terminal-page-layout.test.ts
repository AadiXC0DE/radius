import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const sourcePath = resolve(import.meta.dirname, '../../src/renderer/internal-pages/terminal/main.tsx')

test('the browser terminal page renders only its viewport, with no nested tabs or header gap', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const file = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const sections: ts.JsxElement[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === 'section') {
      sections.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  const terminal = sections.find((node) => node.openingElement.attributes.properties.some((attribute) => (
    ts.isJsxAttribute(attribute) && attribute.name.getText(file) === 'aria-label' &&
    attribute.initializer && ts.isStringLiteral(attribute.initializer) &&
    attribute.initializer.text === 'Terminal'
  )))
  assert.ok(terminal)
  const children = terminal.children.filter((node) => !ts.isJsxText(node) || node.text.trim())
  assert.equal(children.length, 1, 'no hidden header or spacer above the terminal')
  assert.ok(ts.isJsxSelfClosingElement(children[0]))
  assert.equal(children[0].tagName.getText(file), 'TerminalViewport')
  assert.doesNotMatch(source, /TerminalTabsHeader|useTerminalTabReorder|onTabPointer|tabDragVisual/)
  assert.match(terminal.openingElement.getText(file), /h-full min-h-0 flex-col/)
})

test('removing page chrome preserves terminal focus, live session identity and browser metadata', async () => {
  const source = await readFile(sourcePath, 'utf8')
  assert.match(source, /useTerminalPageFocus\(\{/)
  assert.match(source, /useConsumeTerminalFocusIntent\(\{/)
  assert.match(source, /'terminal:focus': \(\) => \{\s+handleFocusTerminal\(\)/)
  assert.match(source, /initialInstanceId,[\s\S]*initialTabsEntry: payload\?\.terminalTabs/)
  assert.match(source, /<TerminalViewport[\s\S]*activeInstanceId=\{activeInstanceId\}[\s\S]*tabs=\{tabs\}/)
  assert.match(source, /post\('terminal:display-changed', display\)/)
  assert.match(source, /postMessage\('terminal:focus-changed', \{ focused \}\)/)
})

test('embedded project terminal docks retain their own tab controls', async () => {
  const source = await readFile(resolve(import.meta.dirname,
    '../../src/renderer/features/terminal/project-terminal-dock.tsx'), 'utf8')
  assert.match(source, /<TerminalTabsHeader/)
  assert.match(source, /onNewTerminal=\{handleNewTerminal\}/)
  assert.match(source, /onCloseTerminalTab=\{handleCloseTerminalTab\}/)
})
