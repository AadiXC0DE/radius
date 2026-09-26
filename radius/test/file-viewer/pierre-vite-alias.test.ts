import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { buildRadiusViteAliases } from '../../build/radius-vite-aliases.ts'

test('the shared Vite aliases resolve and bundle Pierre editing exports', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-pierre-vite-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const entry = join(directory, 'editor.js')
  await writeFile(entry, "export { Editor } from '@pierre/diffs/edit'\nexport { EditProvider, File } from '@pierre/diffs/react'\n")
  const rootDir = process.cwd()
  const aliases = buildRadiusViteAliases({
    rootDir,
    packagesDir: resolve(rootDir, '../packages'),
    stubsDir: resolve(rootDir, 'src/renderer/shared/inspector-stubs'),
  })
  const specifier = '@pierre/diffs/edit'
  const firstMatch = aliases.find(({ find }) => typeof find === 'string'
    ? specifier === find || specifier.startsWith(`${find}/`)
    : find.test(specifier))
  assert.equal(firstMatch?.find, specifier)
  const result = await build({
    configFile: false,
    root: rootDir,
    logLevel: 'silent',
    resolve: { alias: aliases },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['es'] },
    },
  })
  const builds = Array.isArray(result) ? result : [result]
  const entryChunk = builds.flatMap((output) => 'output' in output ? output.output : [])
    .find((output) => output.type === 'chunk' && output.isEntry)
  assert.ok(entryChunk && entryChunk.type === 'chunk')
  assert.deepEqual(entryChunk.exports.sort(), ['EditProvider', 'Editor', 'File'])
})
