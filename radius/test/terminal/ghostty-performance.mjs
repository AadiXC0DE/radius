import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const radius = resolve(import.meta.dirname, '../..')
if (process.env.GHOSTTY_BENCH_STARTUP === '1') {
  await import('./ghostty-startup-benchmark.mjs')
  process.exit(0)
}
const label = process.env.GHOSTTY_BENCH_LABEL || 'current'
assert(/^[a-z0-9-]+$/.test(label))
const runDir = resolve(radius, '../tmp/ghostty-performance', label)
assert(process.env.CODEX_VIRTUAL_DISPLAY_ID, 'Use macos-virtual-display-lab for the visible benchmark')
assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Use the exact lane from make radius-electron-env')
await mkdir(runDir, {recursive:true})
const wasm = await readFile(resolve(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
const bundle = await build({absWorkingDir:radius, bundle:true, write:false, platform:'browser', format:'iife',
  external:['electron','node:process'],
  tsconfig:'tsconfig.web.json', entryPoints:[join(import.meta.dirname, 'fixtures/ghostty-performance-page.ts')],
  define:{__GHOSTTY_WASM_BASE64__:JSON.stringify(wasm.toString('base64'))},
})
const script = process.env.GHOSTTY_BENCH_REUSE === '1' ? await readFile(join(runDir,'page.js'),'utf8') : bundle.outputFiles[0].text
await writeFile(join(runDir, 'page.js'), script)
await writeFile(join(runDir, 'index.html'), '<!doctype html><html><head><style>body{margin:0;background:white}#views{display:grid;grid-template-columns:repeat(2,1fr);gap:4px}.view{position:relative;overflow:hidden;height:230px}</style></head><body><div id="views"></div><script src="./page.js"></script></body></html>')
await writeFile(join(runDir, 'bundle.json'), JSON.stringify({label,sha256:createHash('sha256').update(script).digest('hex'),electron:process.env.RADIUS_ELECTRON_EXEC_PATH},null,2))
const env = {...process.env, GHOSTTY_BENCH_DIR:runDir, GHOSTTY_PTY_MODULE:require.resolve('node-pty')}
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH,[join(import.meta.dirname,'fixtures/ghostty-performance-electron.cjs'),'--use-mock-keychain'],{env,stdio:['ignore','pipe','pipe']})
let output = ''
child.stdout.on('data', c => {output += c})
child.stderr.on('data', c => {output += c})
const timer = setTimeout(()=>child.kill('SIGKILL'),90_000)
let code
try {code = await new Promise((done,reject)=>{child.once('error',reject);child.once('exit',done)})}
finally {clearTimeout(timer)}
await writeFile(join(runDir,'electron.log'),output)
assert.equal(code,0,`${runDir}\n${output.slice(-3000)}`)
const report = JSON.parse(await readFile(join(runDir,'result.json'),'utf8'))
assert.equal(report.passed,true,JSON.stringify(report))
log(JSON.stringify(report,null,2))
log(`Benchmark evidence: ${runDir}`)
