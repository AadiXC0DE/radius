import {Terminal,instantiateGhostty} from '@inspector/ghostty-terminal'
declare const __GHOSTTY_WASM_BASE64__: string
declare const require: (name:string)=>unknown
const {ipcRenderer}=require('electron') as {ipcRenderer:import('electron').IpcRenderer}
const process=require('node:process') as typeof import('node:process')
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
const percentile=(values:number[],p:number)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.floor(values.length*p))]??0
const bytes=Uint8Array.from(atob(__GHOSTTY_WASM_BASE64__),c=>c.charCodeAt(0))

async function main(){
  const {ghostty,evidence}=await instantiateGhostty(bytes)
  const report={passed:false,engine:evidence,cases:[] as Array<Record<string,unknown>>,latencyMetric:'keydown through real PTY to Canvas render completion; not photon latency'}
  for(const count of [1,8]){
    const terminals:Terminal[]=[]
    const hosts:HTMLDivElement[]=[]
    let renders=0,viewports=0,renderMs=0
    for(let i=0;i<count;i++){
      const host=document.createElement('div');host.className='view';document.getElementById('views')!.append(host);hosts.push(host)
      const terminal=new Terminal({ghostty,cols:80,rows:18,fontSize:12,cursorBlink:true,scrollback:5000})
      terminal.open(host);terminals.push(terminal)
      const renderer=terminal.renderer!
      const render=renderer.render.bind(renderer)
      renderer.render=(...args:Parameters<typeof render>)=>{const t=performance.now();render(...args);renderMs+=performance.now()-t;renders++}
      const state=terminal.wasmTerm!
      const viewport=state.getViewport.bind(state)
      state.getViewport=()=>{viewports++;return viewport()}
      terminal.write(Array.from({length:1500},(_,j)=>`line ${j}: Ghostty 日本語 é\r\n`).join(''))
    }
    await sleep(250)
    const measure=async(name:string,run:()=>Promise<void>)=>{
      ipcRenderer.send('bench:phase', `${count}: ${name}`)
      renders=0;viewports=0;renderMs=0
      const cpu=process.cpuUsage(),start=performance.now()
      await run()
      const durationMs=performance.now()-start,used=process.cpuUsage(cpu)
      const memory=process.memoryUsage()
      const result={name,count,durationMs,cpuMs:(used.user+used.system)/1000,cpuPercent:(used.user+used.system)/durationMs/10,renders,viewports,renderMs,rssKiB:memory.rss/1024,jsHeapBytes:memory.heapUsed}
      report.cases.push(result);ipcRenderer.send('bench:partial',report);return result
    }
    await measure('idle',()=>sleep(1000))
    for(const t of terminals)t.scrollToTop()
    await sleep(200)
    await measure('history-idle',()=>sleep(1000))
    await measure('scroll',async()=>{for(let i=0;i<40;i++){for(const t of terminals)t.scrollLines(i%2?3:-3);await frame()}})
    for(let i=0;i<count;i++){terminals[i].setVisible?.(false);hosts[i].remove()}
    await measure('hidden-idle',()=>sleep(1000))
    for(let i=0;i<count;i++){document.getElementById('views')!.append(hosts[i]);terminals[i].setVisible?.(true);terminals[i].scrollToBottom()}
    await sleep(100)
    const chunks=Array.from({length:64},(_,n)=>Array.from({length:64},(_,i)=>`bulk ${n}-${i}: ${'abcdefghij'.repeat(6)}\r\n`).join(''))
    const longTasks:number[]=[]
    const observer=new PerformanceObserver(list=>{for(const e of list.getEntries())longTasks.push(e.duration)})
    observer.observe({type:'longtask',buffered:false})
    await measure('rapid-output',async()=>{
      for(const chunk of chunks){for(const t of terminals){if(typeof t.enqueueOutput==='function')t.enqueueOutput(chunk);else t.write(chunk)}await sleep(0)}
      await Promise.all(terminals.map(t=>t.flushOutput?.()))
      await frame()
    })
    report.cases.at(-1)!.longTasks=longTasks;observer.disconnect()
    ipcRenderer.send('bench:phase', `${count}: typing start`)
    await ipcRenderer.invoke('bench:start')
    const active=terminals[0];active.scrollToBottom();active.focus()
    let pending:{at:number,resolve:()=>void}|undefined
    const latencies:number[]=[]
    const previousRender=active.renderer!.render.bind(active.renderer)
    let echoed=false
    active.renderer!.render=(...args:Parameters<typeof previousRender>)=>{previousRender(...args);if(pending&&echoed){latencies.push(performance.now()-pending.at);pending.resolve();pending=undefined;echoed=false}}
    const core=active.wasmTerm!, previousWrite=core.write.bind(core)
    // Mark echo only when it has actually reached Ghostty, not merely IPC.
    // This remains valid when bulk output has queued ahead of the echo.
    core.write=data=>{previousWrite(data);if(typeof data==='string'&&data.includes('Z'))echoed=true}
    const onOutput=(_event:unknown,data:string)=>{active.write(data)}
    ipcRenderer.on('bench:output',onOutput)
    const data=active.onData(value=>ipcRenderer.send('bench:input',value))
    await sleep(100)
    for(const busy of [false,true]){
      latencies.length=0
      let pumping=busy
      const pump=(async()=>{while(pumping){
        for(const t of terminals){
          if(typeof t.enqueueOutput==='function'){
            if(t.pendingOutputCharacters<128*1024)t.enqueueOutput(chunks[0])
          }else t.write(chunks[0])
        }
        await sleep(0)
      }})()
      try{
        for(let i=0;i<30;i++){
          ipcRenderer.send('bench:phase', `${count}: ${busy?'typing-during-output':'typing'} ${i}`)
          await new Promise<void>((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(new Error('PTY echo timed out')),3000)
            echoed=false
            pending={at:performance.now(),resolve:()=>{clearTimeout(timeout);resolve()}}
            active.textarea!.dispatchEvent(new KeyboardEvent('keydown',{key:'Z',code:'KeyZ',shiftKey:true,bubbles:true,cancelable:true}))
          })
          await sleep(10)
        }
      }finally{pumping=false;await pump}
      await Promise.all(terminals.map(t=>t.flushOutput?.()))
      report.cases.push({name:busy?'typing-during-output':'typing',count,p50Ms:percentile(latencies,.5),p95Ms:percentile(latencies,.95),maxMs:Math.max(...latencies),samples:[...latencies]})
      ipcRenderer.send('bench:partial',report)
    }
    core.write=previousWrite
    data.dispose();ipcRenderer.removeListener('bench:output',onOutput)
    ipcRenderer.send('bench:phase', `${count}: disposing`)
    for(const t of terminals)t.dispose()
    for(const h of hosts)h.remove()
    ipcRenderer.send('bench:partial',report)
  }
  report.passed=true;ipcRenderer.send('bench:done',report)
}
void main().catch(error=>ipcRenderer.send('bench:done',{passed:false,error:String(error.stack??error)}))
