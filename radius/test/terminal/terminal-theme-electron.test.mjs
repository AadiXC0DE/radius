import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')

// Uses the lockfile's Electron and built production CSS in a hidden window.
// Run after build:internal-pages with RADIUS_TERMINAL_THEME_E2E=1.
test('terminal follows live Radius colors without losing output, selection or scrollback', {
  skip: process.env.RADIUS_TERMINAL_THEME_E2E !== '1', timeout: 60_000,
}, async () => {
  const root = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-terminal-theme-'))
  const assets = join(root, 'out/internal-pages/terminal/assets')
  const css = (await Promise.all((await readdir(assets)).filter(name => name.endsWith('.css'))
    .map(name => readFile(join(assets, name), 'utf8')))).join('\n')
  assert(css.includes('--terminal-background'), 'build the current terminal page first')
  const wasm = await readFile(join(root, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  const result = await build({ absWorkingDir: root, bundle: true, write: false, platform: 'browser', format: 'iife',
    tsconfig: 'tsconfig.web.json', stdin: { resolveDir: root, contents: `
    import { Terminal, instantiateGhostty, readTerminalTextRow } from '../packages/ghostty-terminal/src/index';
    import { createTerminalPresentationOptions } from './src/renderer/features/terminal/terminal-presentation';
    import { applyTerminalProfileColor, subscribeTerminalTheme } from './src/renderer/features/terminal/terminal-theme';
    import { PROFILE_COLOR_PALETTE } from './src/shared/profiles/palette';
    const check = (condition, message) => { if (!condition) throw Error(message) };
    // Two frames, then any CSS transition the change started: a computed color
    // read mid-transition is an interpolated (oklab) value, not the theme's.
    const paint = async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})));
    };
    const rgb = hex => [1,3,5].map(offset => parseInt(hex.slice(offset, offset + 2),16));
    const luminance = hex => rgb(hex).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
      .reduce((sum,n,i) => sum + n * [.2126,.7152,.0722][i],0);
    const contrast = (a,b) => (Math.max(luminance(a),luminance(b)) + .05) / (Math.min(luminance(a),luminance(b)) + .05);
    window.runChecks = async () => {
      const { ghostty } = await instantiateGhostty(Uint8Array.from(atob(${JSON.stringify(wasm.toString('base64'))}), c => c.charCodeAt(0)));
      const host = document.getElementById('terminal');
      const frame = document.getElementById('frame');
      const surface = document.getElementById('surface');
      const terminal = new Terminal({ ghostty, ...createTerminalPresentationOptions('light'), cols: 76, rows: 16, cursorBlink: false });
      let stop = subscribeTerminalTheme(terminal, host);
      terminal.open(host);
      terminal.write(Array.from({length: 35}, (_,i) => 'Retained output ' + i + '\\r\\n').join(''));
      terminal.write('\\x1b[31mError\\x1b[0m  \\x1b[32mSuccess\\x1b[0m  \\x1b[33mWarning\\x1b[0m  \\x1b[34mLink\\x1b[0m\\r\\n');
      terminal.write('\\x1b[38;2;18;52;86mTruecolor\\x1b[0m\\r\\n');
      terminal.write('radius % ');
      terminal.select(0, 2, 8);
      terminal.scrollToLine(4);
      const text = () => Array.from({length: terminal.getScrollbackLength() + terminal.rows}, (_,i) => readTerminalTextRow(terminal.wasmTerm,i).text).join('\\n');
      const initial = text(), selected = terminal.getSelection(), history = terminal.getScrollbackLength(), scroll = terminal.viewportY;
      check(selected.length > 0 && history > 0 && scroll > 0, 'fixture must exercise selected scrollback');
      const cases = [];
      for (const mode of ['light','dark']) {
        document.documentElement.dataset.theme = mode;
        document.documentElement.classList.toggle('dark', mode === 'dark');
        for (const profile of PROFILE_COLOR_PALETTE) {
          frame.style.setProperty('--profile-color', profile.hex);
          await paint();
          const theme = terminal.options.theme;
          check(contrast(theme.foreground,theme.background) >= 7, 'default text contrast: ' + profile.id);
          check(contrast(theme.selectionForeground,theme.selectionBackground) >= 4.5, 'selection contrast: ' + profile.id);
          check(contrast(theme.cursor,theme.background) >= 3, 'cursor contrast: ' + profile.id);
          for (const key of ['red','green','yellow','blue','magenta','cyan','brightBlack']) check(contrast(theme[key],theme.background) >= 4.5, key + ' contrast');
          // Compare the actual CSS surface paint and parser default color to
          // the renderer; mismatches produce dark seams and incorrect OSC colors.
          const sample = document.createElement('canvas'); sample.width = sample.height = 1;
          const ctx = sample.getContext('2d'); ctx.fillStyle = getComputedStyle(surface).backgroundColor; ctx.fillRect(0,0,1,1);
          const painted = Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3)).join();
          check(painted === rgb(theme.background).join(), 'padding/canvas seam: ' + JSON.stringify({ mode, profile: profile.id,
            css: getComputedStyle(surface).backgroundColor, painted, theme: theme.background }));
          const last = terminal.wasmTerm.getLine(terminal.wasmTerm.getCursor().y)[0];
          check([last.fg_r,last.fg_g,last.fg_b].join() === rgb(theme.foreground).join(), 'parser colors did not update');
          check(text() === initial && terminal.getSelection() === selected && terminal.getScrollbackLength() === history && terminal.viewportY === scroll, 'theme reset retained state');
          cases.push({mode,profile:profile.id,theme});
        }
      }
      check(new Set(cases.map(c => c.theme.background)).size === 16, 'same-mode profile colors must update');
      // Standalone terminal pages receive the bridge's halo token, not a frame.
      frame.style.removeProperty('--profile-color'); surface.classList.add('terminal-page');
      document.documentElement.style.setProperty('--newtab-halo-rgb','125, 175, 239'); await paint();
      const blue = terminal.options.theme.cursor;
      document.documentElement.style.setProperty('--newtab-halo-rgb','236, 154, 124'); await paint();
      check(terminal.options.theme.cursor !== blue, 'standalone profile update missed');
      // A preload profile event must supersede a stale mint boot token as well.
      document.documentElement.style.setProperty('--newtab-halo-rgb','123, 211, 160');
      applyTerminalProfileColor(document, '#7DAFEF'); await paint();
      const profileBlue = terminal.options.theme.cursor;
      applyTerminalProfileColor(document, '#EC9A7C'); await paint();
      check(terminal.options.theme.cursor !== profileBlue, 'live profile messages must retint the cursor');
      check(terminal.options.theme.cursor === '#ec9a7c', 'mint bootstrap must not override the live profile');
      document.documentElement.dataset.privateBrowsing = 'true'; await paint();
      const privateTheme = JSON.stringify(terminal.options.theme);
      applyTerminalProfileColor(document, '#7BD3A0');
      document.documentElement.style.setProperty('--newtab-halo-rgb','123, 211, 160'); await paint();
      check(JSON.stringify(terminal.options.theme) === privateTheme, 'private theme should keep its own accent');
      delete document.documentElement.dataset.privateBrowsing;
      document.documentElement.style.removeProperty('--terminal-profile-accent');
      stop(); host.remove(); document.documentElement.classList.remove('dark');
      surface.classList.remove('terminal-page'); frame.style.setProperty('--profile-color','#AC97E8');
      document.documentElement.dataset.theme = 'light'; surface.append(host);
      stop = subscribeTerminalTheme(terminal,host); await paint();
      check(text() === initial, 'remount lost output');
      // Explicit program colors must survive theme updates.
      const trueRow = terminal.wasmTerm.getLine(terminal.wasmTerm.getCursor().y - 1)[0];
      check([trueRow.fg_r,trueRow.fg_g,trueRow.fg_b].join() === '18,52,86', 'truecolor output was recolored');
      terminal.scrollToBottom(); terminal.clearSelection(); terminal.select(0,terminal.wasmTerm.getCursor().y - 2,5); await paint();
      window.previewMode = async mode => { document.documentElement.dataset.theme = mode; document.documentElement.classList.toggle('dark',mode === 'dark'); await paint(); };
      return {cases,history,retainedText:true,selectionPreserved:true,truecolorPreserved:true};
    };
    ` } })
  await writeFile(join(dir, 'page.js'), result.outputFiles[0].text)
  await writeFile(join(dir, 'page.html'), `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><style>${css}</style>
    <style>body{margin:0;padding:28px;background:var(--pane-bg-solid);font:12px system-ui}h1{font:500 14px system-ui;margin:0 0 16px;color:var(--theme-fg-primary)}#surface{border:1px solid var(--theme-border-subtle);border-radius:10px;overflow:hidden;padding:6px 10px}#terminal{position:relative}canvas{display:block}</style></head>
    <body><div id="frame"><h1>Radius terminal · Purple theme</h1><section id="surface" class="terminal-surface"><div id="terminal"></div></section></div><script src="page.js"></script></body></html>`)
  await writeFile(join(dir, 'main.cjs'), `
    const {app,BrowserWindow} = require('electron');
    const {writeFileSync} = require('node:fs'); const {join} = require('node:path');
    const dir = process.env.RADIUS_TERMINAL_THEME_DIR;
    app.setPath('userData',join(dir,'profile'));
    app.whenReady().then(async () => { try {
      if(process.platform === 'darwin') app.setActivationPolicy('accessory');
      const win = new BrowserWindow({show:false,width:760,height:450,webPreferences:{offscreen:true,backgroundThrottling:false}});
      await win.loadFile(join(dir,'page.html'));
      const report = await win.webContents.executeJavaScript('runChecks()');
      writeFileSync(join(dir,'result.json'),JSON.stringify(report,null,2));
      for(const mode of ['light','dark']) {
        await win.webContents.executeJavaScript('previewMode(' + JSON.stringify(mode) + ')');
        writeFileSync(join(dir,mode + '.png'),(await win.webContents.capturePage()).toPNG());
      }
      app.exit(0);
    } catch(error) { console.error(error); app.exit(1); } });
  `)
  const env = { ...process.env, RADIUS_TERMINAL_THEME_DIR: dir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(require('electron'), [join(dir, 'main.cjs'), '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timeout = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
  finally { clearTimeout(timeout) }
  await writeFile(join(dir, 'electron.log'), output)
  assert.equal(code, 0, `${dir}\n${output.slice(-5000)}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(report.cases.length, 16)
  log(`Terminal appearance evidence: ${dir}`)
})
