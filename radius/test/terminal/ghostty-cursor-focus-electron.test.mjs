import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')

test('real native split focus outlines inactive Ghostty cursors without suspending output', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 30_000,
}, async () => {
  const root = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-cursor-focus-'))
  const wasm = await readFile(join(root, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  const page = await build({ absWorkingDir: root, bundle: true, write: false,
    platform: 'browser', format: 'iife', stdin: { resolveDir: root, contents: `
      import {Terminal, instantiateGhostty, readTerminalTextRow} from '../packages/ghostty-terminal/src/index';
      (async () => {
        const {ghostty} = await instantiateGhostty(Uint8Array.from(atob(${JSON.stringify(wasm.toString('base64'))}), c => c.charCodeAt(0)));
        const terminal = new Terminal({ghostty, cols: 40, rows: 8, cursorBlink: true, cursorStyle: 'bar',
          theme: {background: '#ffffff', foreground: '#000000', cursor: '#123abc'}});
        terminal.open(document.getElementById('terminal'));
        terminal.write('fixture shell % ');
        let paints = 0;
        terminal.onRender(() => paints++);
        const outlined = () => {
          const {x, y} = terminal.wasmTerm.getCursor(), metrics = terminal.renderer.getMetrics();
          const canvas = terminal.element.querySelector('canvas'), context = canvas.getContext('2d');
          const left = Math.round(x * metrics.width * devicePixelRatio);
          const right = Math.round((x + 1) * metrics.width * devicePixelRatio);
          const top = Math.round(y * metrics.height * devicePixelRatio);
          const bottom = Math.round((y + 1) * metrics.height * devicePixelRatio);
          const midX = Math.floor((left + right) / 2), midY = Math.floor((top + bottom) / 2);
          const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data].join(',');
          return pixel(midX, top) === '18,58,188,255'
            && pixel(right - 1, midY) === '18,58,188,255'
            && pixel(midX, bottom - 1) === '18,58,188,255'
            && pixel(midX, midY) === '255,255,255,255';
        };
        window.cursorProbe = {
          ready: true, focus: () => terminal.focus(), blur: () => terminal.blur(),
          composer: () => document.getElementById('composer').focus(),
          write: () => terminal.write('BACKGROUND'),
          dispose: () => terminal.dispose(),
          state: () => ({documentFocused: document.hasFocus(),
            inputFocused: document.activeElement === terminal.textarea,
            blinking: terminal.renderer?.cursorBlinkInterval !== undefined,
            cursorVisible: terminal.renderer?.cursorVisible, paints,
            outlined: outlined(),
            text: readTerminalTextRow(terminal.wasmTerm, 0).text,
          }),
        };
      })().catch(error => { window.cursorProbe = {error: String(error)} });
    ` } })
  await writeFile(join(dir, 'page.js'), page.outputFiles[0].text)
  await writeFile(join(dir, 'page.html'), '<!doctype html><style>body{margin:0}#terminal{position:relative}</style><input id="composer" placeholder="Chat input"><div id="terminal"></div><script src="page.js"></script>')
  const env = { ...process.env, RADIUS_CURSOR_FOCUS_RUN_DIR: dir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname,
    'fixtures/ghostty-cursor-focus-electron.cjs'), '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 25_000)
  let status
  try {
    status = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) })
  } finally { clearTimeout(timer) }
  await writeFile(join(dir, 'electron.log'), output)
  assert.equal(status, 0, `${dir}\n${output.slice(-3000)}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(report.passed, true, JSON.stringify(report))
  assert.equal(report.cases.length, 2)
  log(`Terminal cursor focus evidence: ${dir}`)
})
