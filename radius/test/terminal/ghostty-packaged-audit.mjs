import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open, readFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { log } from 'node:console'
const { WebAssembly } = globalThis

const root = resolve(import.meta.dirname, '../../..')
assert(process.argv[2], 'Pass the exact packaged Radius.app path')
const resources = join(resolve(process.argv[2]), 'Contents/Resources')
const receipt = JSON.parse(await readFile(join(root, 'packages/ghostty-terminal/assets/ghostty-vt.build.json'), 'utf8'))
const archive = await open(join(resources, 'app.asar'), 'r')
try {
  const size = Buffer.alloc(8); await archive.read(size, 0, 8, 0)
  const header = Buffer.alloc(size.readUInt32LE(4)); await archive.read(header, 0, header.length, 8)
  const offset = header.length - header.readUInt32LE(0)
  const tree = JSON.parse(header.subarray(offset + 4, offset + 4 + header.readInt32LE(offset)).toString())
  assert.equal(tree.files.node_modules?.files?.['@xterm'], undefined)
} finally { await archive.close() }
const pages = []
for (const page of ['chat', 'newtab', 'terminal']) {
  const directory = join(resources, 'app.asar.unpacked/out/radius-webui-resources/pages', page, 'assets')
  const names = await readdir(directory), wasm = names.filter(name => /^ghostty-vt-.*\.wasm$/.test(name))
  assert.equal(wasm.length, 1)
  const bytes = await readFile(join(directory, wasm[0]))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  assert.equal(sha256, receipt.sha256)
  const exports = WebAssembly.Module.exports(new WebAssembly.Module(bytes)).map(entry => entry.name)
  assert(exports.includes('ghostty_terminal_write'))
  assert(exports.includes('radius_ghostty_history_row_wrapped'))
  const scripts = (await Promise.all(names.filter(name => name.endsWith('.js')).map(name => readFile(join(directory, name), 'utf8')))).join('\n')
  assert(scripts.includes('terminal-experience'), `${page}: terminal controls were not bundled`)
  assert(scripts.includes('setOutputPaused'), `${page}: output flow control was not bundled`)
  pages.push({ page, bytes: bytes.length, sha256, controls: true, flowControl: true })
}
for (const name of ['libghostty.txt', 'ghostty-web.txt']) {
  assert((await readFile(join(resources, 'licenses', name), 'utf8')).includes('Permission is hereby granted'))
}
log(JSON.stringify({ passed: true, artifactOnly: true, pages, licenses: true, noXtermPackages: true }, null, 2))
