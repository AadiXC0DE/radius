import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { log } from 'node:console'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')

test('real Ghostty canvas preserves blank cells and output through repeated split resizing', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 30_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = await mkdtemp(join(tmpdir(), 'radius-ghostty-resize-'))
  const wasm = await readFile(join(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  const page = await build({ absWorkingDir: radius, bundle: true, write: false, platform: 'browser', format: 'iife',
    define: { __GHOSTTY_WASM__: JSON.stringify(wasm.toString('base64')) },
    stdin: { resolveDir: radius, contents: String.raw`
      import { Terminal, instantiateGhostty } from '../packages/ghostty-terminal/src/index';
      window.runResizeChecks = async () => {
        const bytes = Uint8Array.from(atob(__GHOSTTY_WASM__), c => c.charCodeAt(0));
        const { ghostty, evidence } = await instantiateGhostty(bytes);
        const host = document.getElementById('terminal');
        const lines = Array.from({ length: 80 }, (_, i) => ['directory-' + i, 'file-' + i, 'other-' + i]);
        const output = lines.map(([dir, file, other]) => '\x1b[34m' + dir + '\x1b[0m\t' + file + '\t' + other + '\r\n').join('');
        const expected = lines.flat().join('');
        const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const check = (core, blank = false) => {
          const rows = Array.from({ length: core.getScrollbackLength() }, (_, y) => core.getScrollbackLine(y));
          for (let y = 0; y < core.rows; y++) rows.push(core.getLine(y));
          const text = rows.flatMap(row => row.map(cell => {
            if (cell.codepoint > 127 || (blank && cell.codepoint !== 0)) throw Error('Unexpected blank/output cell: ' + cell.codepoint);
            return String.fromCodePoint(cell.codepoint || 32);
          })).join('').replace(/\s/g, '');
          if (!blank && text !== expected) throw Error('Resize lost or added terminal output');
        };
        const cases = [];
        for (let cycle = 0; cycle < 6; cycle++) {
          const terminal = new Terminal({ ghostty, cols: 120, rows: 30, cursorBlink: false, cursorStyle: 'bar', fontSize: 12,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', scrollback: 5000,
            theme: { background: '#ffffff', foreground: '#24292f', cursor: '#111827' } });
          terminal.open(host);
          try {
            check(terminal.wasmTerm, true);
            terminal.write(output);
            for (const [cols, rows] of [[120, 30], [48, 30], [140, 40], [43, 44], [120, 30], [48, 30]]) {
              terminal.resize(cols, rows);
              await paint();
              check(terminal.wasmTerm);
              const canvas = host.querySelector('canvas');
              const metrics = terminal.renderer.getMetrics();
              if (canvas.width !== Math.floor(cols * metrics.width * devicePixelRatio)) throw Error('Stale canvas width');
              if (canvas.height !== Math.floor(rows * metrics.height * devicePixelRatio)) throw Error('Stale canvas height');
              cases.push({ cycle, cols, rows, history: terminal.getScrollbackLength() });
            }
            // Keep the last painted terminal for the screenshot, after all
            // state/resize assertions have run against the production renderer.
            if (cycle === 5) {
              const canvas = host.querySelector('canvas');
              const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
              let ink = 0;
              for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 180 && pixels[i + 3] > 0) ink++;
              if (ink < 100) throw Error('Terminal did not paint its output');
              window.disposeResizeTerminal = () => terminal.dispose();
              return { evidence, cases, scale: devicePixelRatio, ink, image: canvas.toDataURL() };
            }
          } finally { if (cycle !== 5) terminal.dispose(); }
        }
      };
    ` } })
  await writeFile(join(runDir, 'page.js'), page.outputFiles[0].text)
  await writeFile(join(runDir, 'page.html'), '<!doctype html><style>body{margin:16px;background:#e8e8ed;font:12px system-ui}#terminal{background:white;padding:12px;border-radius:10px;width:384px;height:500px;overflow:hidden}h3{font-weight:500}</style><h3>Terminal after repeated split resizing</h3><div id="terminal"></div><script src="page.js"></script>')
  await writeFile(join(runDir, 'main.cjs'), String.raw`
    const { app, BrowserWindow, screen } = require('electron');
    const { writeFileSync } = require('node:fs');
    const { join } = require('node:path');
    const assert = require('node:assert/strict');
    const dir = process.env.GHOSTTY_RESIZE_DIR;
    app.setPath('userData', join(dir, 'profile'));
    app.whenReady().then(async () => {
      app.setActivationPolicy('accessory');
      const display = screen.getAllDisplays().find(d => String(d.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID);
      assert(display);
      assert.equal(display.bounds.x, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X));
      assert.equal(display.bounds.y, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y));
      const window = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20,
        width: 460, height: 630, webPreferences: { backgroundThrottling: false } });
      await window.loadFile(join(dir, 'page.html'));
      const b = window.getBounds();
      assert(b.x >= display.bounds.x && b.y >= display.bounds.y && b.x + b.width <= display.bounds.x + display.bounds.width && b.y + b.height <= display.bounds.y + display.bounds.height);
      window.showInactive();
      const result = await window.webContents.executeJavaScript('runResizeChecks()');
      assert.equal(result.cases.length, 36);
      assert.equal(result.scale, Number(process.env.CODEX_VIRTUAL_DISPLAY_SCALE_FACTOR));
      writeFileSync(join(dir, 'terminal.png'), Buffer.from(result.image.split(',')[1], 'base64'));
      delete result.image;
      writeFileSync(join(dir, 'screenshot.png'), (await window.webContents.capturePage()).toPNG());
      writeFileSync(join(dir, 'result.json'), JSON.stringify({ passed: true, ...result }, null, 2));
      await window.webContents.executeJavaScript('disposeResizeTerminal()');
      window.destroy(); app.exit(0);
    }).catch(error => { writeFileSync(join(dir, 'failure.txt'), error.stack); app.exit(1); });
  `)
  const env = { ...process.env, GHOSTTY_RESIZE_DIR: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(runDir, 'main.cjs'), '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 25_000)
  let code
  try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(code, 0, `${runDir}\n${output.slice(-1500)}`)
  assert.equal(JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8')).passed, true)
  log(`Ghostty resize render evidence: ${runDir}`)
})
