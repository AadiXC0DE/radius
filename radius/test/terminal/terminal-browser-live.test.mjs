import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
test('terminal-browser pixel clicks and wheel traverse the live Radius PTY', {
  skip: !process.env.RADIUS_TERMINAL_BROWSER_SCOPE || !process.env.RADIUS_TERMINAL_BROWSER_KEY, timeout: 60000,
}, async () => {
const cli=process.env.TERMINAL_BROWSER_BIN || 'terminal-browser';
const evidenceDir=await mkdtemp(join(tmpdir(),'radius-terminal-browser-'));
const port=Number(process.env.RADIUS_CDP_PORT || 12337);
const scope=process.env.RADIUS_TERMINAL_BROWSER_SCOPE;
const key=process.env.RADIUS_TERMINAL_BROWSER_KEY;
const browser=(script)=>JSON.parse(execFileSync(cli,['action','--browser',key,'--','eval',script],{encoding:'utf8',timeout:10000}));
const targets=await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
const target=targets.find(t=>t.url.includes(`scopeId=${scope}&`));
assert(target,'Radius terminal target');
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('CDP connection timed out')),5000);ws.onopen=()=>{clearTimeout(timer);resolve()};ws.onerror=error=>{clearTimeout(timer);reject(error)}});
let next=0; const pending=new Map();
ws.onmessage=({data})=>{const r=JSON.parse(data);if(pending.has(r.id)){pending.get(r.id)(r);pending.delete(r.id)}};
async function send(method,params={}) {
  const r=await new Promise((resolve,reject)=>{const id=++next;const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP ${method} timed out`))},10000);pending.set(id,r=>{clearTimeout(timer);resolve(r)});ws.send(JSON.stringify({id,method,params}))});
  if(r.error)throw new Error(JSON.stringify(r.error));return r.result;
}
async function evaluate(expression) {const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const samples=[];
try {
  const info=await evaluate('({dataset:{...document.querySelector("[data-terminal-engine]").dataset},rect:document.querySelector("canvas").getBoundingClientRect().toJSON(),dpr:devicePixelRatio})');
  assert.equal(info.dataset.terminalEngineSha256,JSON.parse(await readFile(new URL('../../../packages/ghostty-terminal/assets/ghostty-vt.build.json',import.meta.url),'utf8')).sha256);
  await evaluate('(()=>{const bridge=window.__testOriginalTerminalBridge ||= window.browserShell.terminal;window.__mouseWrites=[];window.browserShell={...window.browserShell,terminal:{...bridge,write:r=>{window.__mouseWrites.push(r.data);if(window.__mouseWrites.length>2000)window.__mouseWrites.shift();return bridge.write(r)}}};return true})()');
  browser('scrollTo(0,0)');await pause(200);
  // Fresh colors make stale frames from a previous run ineligible as evidence.
  const green=30+Math.floor(Math.random()*190),blue=30+Math.floor(Math.random()*190);
  const geometry=browser(`(()=>{window.events=[];const x=Math.min(24,Math.floor(innerWidth/10)),y=Math.min(90,Math.floor(innerHeight/10));const positions=[[x,y],[innerWidth-x-14,y],[x,innerHeight-y-14],[innerWidth-x-14,innerHeight-y-14],[Math.floor(innerWidth/2)-7,Math.floor(innerHeight/2)-7]];for(const [i,[x,y]] of positions.entries()){let m=document.getElementById('probe-'+i);if(!m){m=document.createElement('div');m.id='probe-'+i;document.body.append(m)}Object.assign(m.style,{position:'fixed',left:x+'px',top:y+'px',width:'14px',height:'14px',background:'rgb('+(241-i*11)+',${green},${blue})',zIndex:2147483647});}return {width:innerWidth,height:innerHeight,positions}})()`);
  let markers;
  for(let attempt=0;attempt<60;attempt++) {
    markers=await evaluate(`(()=>{const c=document.querySelector('canvas'),r=c.getBoundingClientRect(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;const boxes=Array.from({length:5},()=>({minX:Infinity,maxX:-1,minY:Infinity,maxY:-1}));for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){const j=(y*c.width+x)*4;if(d[j+1]===${green}&&d[j+2]===${blue}){const i=(241-d[j])/11;if(Number.isInteger(i)&&i>=0&&i<5){const b=boxes[i];b.minX=Math.min(b.minX,x);b.maxX=Math.max(b.maxX,x);b.minY=Math.min(b.minY,y);b.maxY=Math.max(b.maxY,y)}}}return boxes.map(b=>b.maxX<0?null:{x:r.left+(b.minX+b.maxX+1)/2*r.width/c.width,y:r.top+(b.minY+b.maxY+1)/2*r.height/c.height,w:(b.maxX-b.minX+1)*r.width/c.width,h:(b.maxY-b.minY+1)*r.height/c.height})})()`);
    if(markers.every(m=>m && m.w>=13 && m.h>=13))break;
    await pause(100);
  }
  assert(markers.every(m=>m && m.w>=13 && m.h>=13),`all five complete marker images must be visible: ${JSON.stringify(markers)}`);
  // Far-apart marker centers measure the actual browser-to-terminal scale;
  // anti-aliased single-rectangle edges are not a reliable scale estimate.
  const scaleX=(markers[1].x-markers[0].x)/(geometry.positions[1][0]-geometry.positions[0][0]);
  const scaleY=(markers[2].y-markers[0].y)/(geometry.positions[2][1]-geometry.positions[0][1]);
  for(let i=0;i<markers.length;i++) {
    for(const offset of [-5,0,5]) {
    // terminal-browser may scale its web surface with the terminal font.
    // Click the observed image, converting fixture CSS offsets through it.
    const point={...markers[i],x:Math.round(markers[i].x+offset*scaleX),y:Math.round(markers[i].y+offset*scaleY)};
    browser('window.events=[]');
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y,button:'none'});
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
    await pause(120);
    const events=browser('window.events');
    const pressed=events.find(e=>e.type==='mousedown'),released=events.find(e=>e.type==='mouseup');
    assert(pressed&&released,`click ${i} reaches the browser`);
    const expected={x:geometry.positions[i][0]+7+offset,y:geometry.positions[i][1]+7+offset};
    const error={x:Math.abs(pressed.x-expected.x),y:Math.abs(pressed.y-expected.y)};
    samples.push({point,expected,actual:pressed,error});
    assert(error.x<=1&&error.y<=1,`pixel click ${i}: ${JSON.stringify(samples.at(-1))}`);
    }
  }
  browser('window.events=[]');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:markers[4].x,y:markers[4].y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:markers[4].x+33,y:markers[4].y+17,button:'left',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:markers[4].x+33,y:markers[4].y+17,button:'left',clickCount:1});
  await pause(150);
  const drag=browser('window.events');
  assert(drag.some(e=>e.type==='mousemove'&&e.buttons===1),'drag retains the pressed button');
  assert(drag.some(e=>e.type==='mouseup'&&e.buttons===0),'release ends the drag');
  const writes=await evaluate('window.__mouseWrites');
  assert(writes.some(w=>/\x1b\[<0;[0-9]{3,};[0-9]+M/.test(w)),'must use pixel positions, not whole cells');
  const input=browser(`(()=>{const i=document.querySelector('input');Object.assign(i.style,{position:'fixed',left:'40px',top:Math.min(125,Math.floor(innerHeight/3))+'px',width:Math.min(190,innerWidth-70)+'px',height:'28px',boxSizing:'border-box',fontSize:'14px',padding:'3px',margin:'0',zIndex:2147483646});i.value='';return i.getBoundingClientRect().toJSON()})()`);
  await pause(150);
  const inputPoint={x:markers[0].x+(input.x+input.width/2-geometry.positions[0][0]-7)*scaleX,
    y:markers[0].y+(input.y+input.height/2-geometry.positions[0][1]-7)*scaleY};
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...inputPoint,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...inputPoint,button:'left',clickCount:1});
  await send('Input.insertText',{text:'Pixel accurate 123 ✓'});
  await pause(150);
  const typed=browser('document.querySelector("input").value');
  assert.equal(typed,'Pixel accurate 123 ✓','typing traverses Radius and terminal-browser exactly once');
  const before=browser('scrollY');
  for(let i=0;i<16;i++)await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:markers[4].x,y:markers[4].y,deltaY:80,deltaX:0});
  await pause(300);
  const after=browser('scrollY');
  assert(after>before,`wheel scrolls browser: ${before} -> ${after}`);
  const result={passed:true,scope,key,engine:info.dataset,dpr:info.dpr,geometry,samples,maxError:Math.max(...samples.flatMap(s=>[s.error.x,s.error.y])),drag,typed,scroll:{before,after}};
  await writeFile(join(evidenceDir,'result.json'),JSON.stringify(result,null,2));
  const screenshot=await send('Page.captureScreenshot',{format:'png'});
  await writeFile(join(evidenceDir,'terminal.png'),Buffer.from(screenshot.data,'base64'));
  console.log(JSON.stringify({evidenceDir,...result},null,2));
} finally {
  await evaluate('(()=>{if(window.__testOriginalTerminalBridge)window.browserShell={...window.browserShell,terminal:window.__testOriginalTerminalBridge};return true})()').catch(()=>{});
  try{execFileSync(cli,['action','--browser',key,'done'],{stdio:'ignore',timeout:10000})}catch{}
  ws.close();
}

});
