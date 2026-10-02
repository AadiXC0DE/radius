import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { Buffer } from 'node:buffer'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const root = resolve(import.meta.dirname, '../..')

test('main enforces shared resize ownership and releases backpressure on view closure', async () => {
  // The production service and lease registry execute. Only OS/process and
  // unrelated workspace services are replaced, keeping this test deterministic.
  const session = `
    export const DEFAULT_TERMINAL_INSTANCE_ID='default'; export const sessions=[];
    export class BrowserShellTerminalSession {
      constructor(request,path){this.snapshot={id:'pty-'+sessions.length,state:'running',projectPath:path,cols:80,rows:24};this.pauses=[];this.resizes=[];sessions.push(this)}
      start(){return this.getSnapshot()} getSnapshot(){return {...this.snapshot}} getReplayData(){return ''} getReplayCursor(){return 0}
      resize(request){this.resizes.push(request);Object.assign(this.snapshot,{cols:request.cols,rows:request.rows});return this.getSnapshot()}
      setOutputPaused(value){this.pauses.push(value)} stop(){this.snapshot.state='exited';return this.getSnapshot()}
    }`
  const stubs = {
    'terminal-session.ts': session,
    'project-settings-service': 'export const getProjectSettingsSnapshot=()=>({effective:{scripts:{runScripts:[]}}});',
    'worktree-service': 'export const resolveSourceProjectPathForWorkspace=path=>path;',
    'workspace-activity-guard': 'export const assertWorkspaceActivityAllowed=()=>{}; export const isPathWithinWorkspace=(a,b)=>a===b;',
  }
  const bundled = await build({absWorkingDir:root,bundle:true,write:false,platform:'node',format:'esm',tsconfig:'tsconfig.test.json',
    stdin:{resolveDir:root,contents:`export {BrowserShellTerminalService} from './src/main/lib/terminal/terminal-service.ts';export {sessions} from './src/main/lib/terminal/terminal-session.ts';`},
    plugins:[{name:'isolated-terminal-service',setup(build){
      build.onResolve({filter:/(terminal-session\.ts|project-settings-service|worktree-service|workspace-activity-guard)$/},args=>({path:args.path.split('/').at(-1),namespace:'fixture'}))
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'js'}))
    }}],
  })
  const {BrowserShellTerminalService,sessions}=await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
  const service=new BrowserShellTerminalService()
  const request={projectPath:root,scopeId:'test',conversationId:'test'}
  const start=service.start({...request,ownerId:'dock'}); assert.equal(start.success,true)
  const terminalId=start.snapshot.id
  assert.equal(service.start({...request,ownerId:'popout'}).snapshot.id,terminalId)
  assert.equal(service.resize({terminalId,ownerId:'popout',cols:100,rows:30}).snapshot.cols,80)
  assert.equal(sessions[0].resizes.length,0,'passive non-controlling view cannot resize the shared PTY')
  service.resize({terminalId,ownerId:'popout',cols:100,rows:30,claimControl:true})
  assert.equal(sessions[0].resizes.length,1)
  service.resize({terminalId,ownerId:'dock',cols:40,rows:10})
  assert.equal(sessions[0].resizes.length,1)
  assert.equal(service.resize({terminalId,ownerId:'forged',cols:40,rows:10,claimControl:true}).success,false)
  assert.equal(service.setOutputPaused({terminalId,ownerId:'forged',paused:true}).success,false)
  service.setOutputPaused({terminalId,ownerId:'dock',paused:true})
  service.setOutputPaused({terminalId,ownerId:'popout',paused:true})
  service.setOutputPaused({terminalId,ownerId:'dock',paused:false})
  assert.equal(sessions[0].pauses.at(-1),true)
  service.stop(terminalId,'popout')
  assert.equal(sessions[0].pauses.at(-1),false,'closing the stalled consumer resumes the surviving view')
  assert.equal(service.getSnapshot(terminalId).state,'running')
  service.resize({terminalId,ownerId:'dock',cols:40,rows:10})
  assert.equal(sessions[0].resizes.length,2,'surviving lease becomes controller')
  service.stop(terminalId,'dock')
  assert.equal(service.getSnapshot(terminalId).state,'exited')
  assert.equal(service.setOutputPaused({terminalId,ownerId:'dock',paused:true}).success,false)
})
