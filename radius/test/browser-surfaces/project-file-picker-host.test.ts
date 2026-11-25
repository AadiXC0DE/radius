import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// Execute the registered production callbacks, including parent resolution and
// result handling, without booting the entire application entry point.
const source = ts.createSourceFile('main.ts', readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
function callback(channel: string): string {
  let handler: ts.Expression | undefined
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'ipcMain.handle'
      && node.arguments[0]?.getText(source) === channel) handler = node.arguments[1]
    ts.forEachChild(node, visit)
  }
  visit(source)
  assert.ok(handler, channel)
  return ts.transpileModule(`exports.handler = ${handler.getText(source)}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
}

// The folder picker is shared with the "add a project" card, so it lives beside that card's
// handler; the registered callback only names it. It is run from its own source, like the callbacks.
const pickerSource = ts.createSourceFile('add-project-ipc.ts', readFileSync(new URL('../../src/main/features/workspaces/add-project-ipc.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
function declared(name: string): string {
  let declaration: ts.FunctionDeclaration | undefined
  ts.forEachChild(pickerSource, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node
  })
  assert.ok(declaration, name)
  return ts.transpileModule(`exports.${name} = ${declaration.getText(pickerSource).replace(/^export\s+/, '')}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
}

for (const channel of ['CHAT_PICK_PROJECT_DIRECTORY_CHANNEL', 'CHAT_PICK_FILES_CHANNEL', 'BROWSER_SHELL_SAVE_TEXT_FILE_CHANNEL']) {
  for (const retained of [false, true]) {
    test(`${channel} uses the originating visible host (retained Space: ${retained})`, async () => {
      const host = { id: 1, visible: true }, runtime = { id: 2, visible: false }
      const otherWindow = { id: 3, visible: true }
      const sender = { id: 12 }
      let parent: typeof host | undefined
      let options: { title: string } | undefined
      let canceled = false
      const writes: unknown[][] = []
      const show = async (window: typeof host, value: { title: string }) => {
        parent = window; options = value
        // Native sheets order their parent onscreen: expose the old bug.
        window.visible = true
        return { canceled, filePaths: canceled ? [] : ['/fixture/project'], filePath: canceled ? undefined : '/fixture/plan.md' }
      }
      const exports = {} as {
        handler(event: unknown, request?: unknown): Promise<{ success: boolean; path?: string }>
        pickProjectDirectory?: unknown
      }
      const context: Record<string, unknown> = {
        exports, BrowserWindow: {
          fromWebContents: (contents: unknown) => { assert.equal(contents, sender); return retained ? runtime : host },
          getFocusedWindow: () => otherWindow,
        },
        profileSpaceHost: (window: typeof host) => { assert.equal(window, retained ? runtime : host); return host },
        dialog: { showOpenDialog: show, showSaveDialog: show },
        writeUtf8File: async (...args: unknown[]) => { writes.push(args) },
        createChatFileAttachmentsFromPaths: async () => [],
        createChatImageAttachmentsFromPaths: async () => [],
      }
      runInNewContext(declared('pickProjectDirectory'), context)
      context.pickProjectDirectory = exports.pickProjectDirectory
      runInNewContext(callback(channel), context)
      const result = await exports.handler({ sender }, { content: 'plan' })
      assert.equal(result.success, true)
      assert.equal(parent, host, 'never parent the picker to a hidden Space or another browser window')
      assert.equal(runtime.visible, false, 'opening the picker must not reveal a separate Space window')
      assert.ok(options?.title)
      if (channel === 'CHAT_PICK_PROJECT_DIRECTORY_CHANNEL') assert.equal(result.path, '/fixture/project')
      if (channel === 'BROWSER_SHELL_SAVE_TEXT_FILE_CHANNEL') assert.deepEqual(writes, [['/fixture/plan.md', 'plan']])
      canceled = true
      assert.equal((await exports.handler({ sender }, { content: 'plan' })).success, false)
      assert.equal(runtime.visible, false)
    })
  }
}
