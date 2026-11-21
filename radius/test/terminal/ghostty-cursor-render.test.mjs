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
test('bar cursor rasterizes at full font height and aligns with the text baseline', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 25_000,
}, async () => {
  const root = resolve(import.meta.dirname, '../..')
  const runDir = await mkdtemp(join(tmpdir(), 'radius-ghostty-cursor-'))
  const page = await build({ absWorkingDir: root, bundle: true, write: false, platform: 'browser', format: 'iife',
    stdin: { resolveDir: root, contents: String.raw`
      import {CanvasRenderer} from '../packages/ghostty-terminal/vendor/ghostty-web/lib/renderer';
      window.runCursorChecks=async()=>{
        const text='quentin@workstation-studio ~ % ', lines=[text+'pwd','/Users/dev',text], scale=devicePixelRatio, results=[];
        for(const before of [true,false]){
          const label=document.createElement('div');label.textContent=before?'Before':'After';document.body.append(label);
          const canvas=document.createElement('canvas');document.body.append(canvas);
          const renderer=new CanvasRenderer(canvas,{fontSize:12,fontFamily:'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',cursorStyle:'bar',cursorBlink:false,
            theme:{background:'#ffffff',foreground:'#24292f',cursor:'#111827'}});
          renderer.setFocused(true);
          if(before){
            // Reproduce the previous M-ink measurement while retaining the
            // production text/cursor drawing code for the baseline comparison.
            renderer.measureFont=()=>{
              const context=document.createElement('canvas').getContext('2d');
              context.font='12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
              const m=context.measureText('M'),ascent=m.actualBoundingBoxAscent||12*.8,descent=m.actualBoundingBoxDescent||12*.2;
              return {width:Math.ceil(m.width),height:Math.ceil(ascent+descent)+2,baseline:Math.ceil(ascent)+1};
            };
            renderer.remeasureFont();
          }
          const cells=lines.map(line=>Array.from({length:38},(_,i)=>({codepoint:line.codePointAt(i)||0,fg_r:36,fg_g:41,fg_b:47,bg_r:255,bg_g:255,bg_b:255,
            flags:0,width:1,hyperlink_id:0,grapheme_len:0})));
          const buffer={getLine:y=>cells[y],getCursor:()=>({x:text.length,y:2,visible:true}),getDimensions:()=>({cols:38,rows:3}),isRowDirty:()=>true,clearDirty(){}};
          renderer.render(buffer,true);
          const metrics=renderer.getMetrics(), context=canvas.getContext('2d');
          const pixels=context.getImageData(0,0,canvas.width,canvas.height), points=[];
          for(let y=0;y<canvas.height;y++)for(let x=Math.floor(text.length*metrics.width*scale);x<canvas.width;x++){
            const at=(y*canvas.width+x)*4;
            if(pixels.data[at]===17&&pixels.data[at+1]===24&&pixels.data[at+2]===39&&pixels.data[at+3]===255)points.push({x,y});
          }
          if(!points.length)throw Error('Cursor was not rasterized');
          const minX=Math.min(...points.map(p=>p.x)), maxX=Math.max(...points.map(p=>p.x));
          const minY=Math.min(...points.map(p=>p.y)), maxY=Math.max(...points.map(p=>p.y));
          const font=context.measureText('Mg');
          results.push({before,scale,metrics,font:{ascent:font.fontBoundingBoxAscent,descent:font.fontBoundingBoxDescent,glyphAscent:font.actualBoundingBoxAscent,glyphDescent:font.actualBoundingBoxDescent},widthPixels:maxX-minX+1,heightPixels:maxY-minY+1,top:minY,pixels:points.length,image:canvas.toDataURL()});
          renderer.dispose();
        }
        await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
        return results;
      };
    ` } })
  await writeFile(join(runDir, 'page.js'), page.outputFiles[0].text)
  await writeFile(join(runDir, 'page.html'), '<!doctype html><style>body{margin:20px;background:#f2f3f5;font:12px system-ui}canvas{display:block;margin:8px 0 22px;background:white;padding:12px;border-radius:8px}div{color:#555}</style><script src="page.js"></script>')
  await writeFile(join(runDir, 'main.cjs'), String.raw`
    const {app,BrowserWindow,screen}=require('electron');
    const {writeFileSync}=require('node:fs');const {join}=require('node:path');const assert=require('node:assert/strict');
    const dir=process.env.GHOSTTY_CURSOR_DIR;app.setPath('userData',join(dir,'profile'));
    app.whenReady().then(async()=>{
      app.setActivationPolicy('accessory');
      const display=screen.getAllDisplays().find(d=>String(d.id)===process.env.CODEX_VIRTUAL_DISPLAY_ID);
      assert(display);assert.equal(display.bounds.x,Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X));assert.equal(display.bounds.y,Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y));
      const window=new BrowserWindow({show:false,x:display.bounds.x+20,y:display.bounds.y+20,width:500,height:360,webPreferences:{backgroundThrottling:false}});
      await window.loadFile(join(dir,'page.html'));
      const b=window.getBounds();assert(b.x>=display.bounds.x&&b.y>=display.bounds.y&&b.x+b.width<=display.bounds.x+display.bounds.width&&b.y+b.height<=display.bounds.y+display.bounds.height);
      window.showInactive();
      const results=await window.webContents.executeJavaScript('runCursorChecks()');
      const [before,after]=results;assert.equal(after.scale,Number(process.env.CODEX_VIRTUAL_DISPLAY_SCALE_FACTOR));
      assert.equal(after.widthPixels,Math.max(1,Math.round(after.scale)));assert.equal(after.widthPixels,before.widthPixels);
      assert.equal(after.metrics.width,before.metrics.width);
      assert.equal(after.metrics.baseline,Math.ceil(after.font.ascent)+1);
      assert.equal(after.metrics.height,Math.ceil(after.font.ascent+after.font.descent)+2);
      assert.equal(after.heightPixels,Math.round(after.metrics.height*after.scale));assert(after.heightPixels>before.heightPixels);
      assert.equal(after.top,Math.round(2*after.metrics.height*after.scale));
      assert(after.metrics.baseline>before.metrics.baseline,'the taller caret must extend higher relative to the text baseline');
      assert(after.metrics.height-after.metrics.baseline<=before.metrics.height-before.metrics.baseline,'do not add more space below the baseline');
      assert.equal(after.pixels,after.widthPixels*after.heightPixels);
      for(const r of results){writeFileSync(join(dir,r.before?'before.png':'after.png'),Buffer.from(r.image.split(',')[1],'base64'));delete r.image;}
      writeFileSync(join(dir,'comparison.png'),(await window.webContents.capturePage()).toPNG());
      writeFileSync(join(dir,'result.json'),JSON.stringify({passed:true,results,display:display.bounds},null,2));window.destroy();app.exit(0);
    }).catch(error=>{writeFileSync(join(dir,'failure.txt'),error.stack);app.exit(1)});
  `)
  const env = { ...process.env, GHOSTTY_CURSOR_DIR: runDir }; delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(runDir, 'main.cjs'), '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk }); child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 20_000)
  let status
  try { status = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(status, 0, `${runDir}
${output.slice(-1000)}`)
  const result = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(result.passed, true)
  log(`Cursor rendering evidence: ${runDir}`)
  log(JSON.stringify(result))
})
