import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile, symlink, stat, rename, realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { URL } from 'node:url'
import { setTimeout } from 'node:timers'
import process from 'node:process'
import console from 'node:console'
import test from 'node:test'
import { makeFixture, until, json } from '../lib/last-surface-close-radius-app.mjs'

const radius = resolve(import.meta.dirname,'../..'), repo=resolve(radius,'..')
const enabled=process.env.RADIUS_PACKAGED_CLOSE_UPDATE_E2E==='1' && process.env.CODEX_VIRTUAL_DISPLAY_ID
test('signed packaged Radius installs through ShipIt, relaunches a new version and restores retained terminal split',{
  // This includes two full packages, timestamped Developer ID signing and ZIP
  // compression. Each signed package can take eight minutes on a busy host.
  // Keep the actual install/relaunch deadline below at 240 seconds; a slow
  // packager must not consume the runtime acceptance budget before launch.
  // Needs Developer ID signing and ShipIt, so it never runs on app CI runners.
  skip:!enabled && 'Set RADIUS_PACKAGED_CLOSE_UPDATE_E2E=1 on a Mac with Developer ID signing and a virtual display',timeout:30*60*1000,
},async()=>{
  const customDist=process.env.RADIUS_PACKAGED_ELECTRON_DIST
  const receiptPath=customDist && join(customDist,'build-receipt.json')
  const receiptText=receiptPath && await readFile(receiptPath,'utf8')
  const receipt=receiptText && JSON.parse(receiptText)
  if(receipt)assert.equal(await realpath(receipt.binary.path),await realpath(join(customDist,'Electron.app/Contents/MacOS/Electron')))
  const expectedElectron=receipt ? receipt.binary.version.replace(/^v/,'') :
    JSON.parse(await readFile(join(radius,'node_modules/electron/package.json'),'utf8')).version
  const reuse=process.env.RADIUS_PACKAGED_REUSE_DIR
  const dir=reuse ? resolve(reuse) : await mkdtemp(join(repo,'tmp/packaged-close-update-'))
  assert(dir.startsWith(join(repo,'tmp/packaged-close-update-')),'only this test owns reusable artifacts')
  const savedConfig=reuse ? JSON.parse(await readFile(join(dir,'update-lab-config.json'),'utf8')) : null
  if(reuse) {
    for(const [source,target] of [['packaged-update-lab-bootstrap.cjs','update-lab-bootstrap.cjs'],['packaged-update-lab-retry.cjs','packaged-update-lab-retry.cjs']])
      assert.equal(await readFile(join(dir,'workspace/radius/out/main',target),'utf8'),
        await readFile(join(import.meta.dirname,'fixtures',source),'utf8'),'rebuild packages when a test entrypoint dependency changes')
    const suffix=`.previous-${Date.now()}`
    for(const name of ['profile','home','radius-home','codex-home','installed','packaged-events.jsonl','failure.json','result.json','expected.json','restored.json','initial-app.log'])
      await rename(join(dir,name),join(dir,name+suffix)).catch(e=>{if(e.code!=='ENOENT')throw e})
  }
  console.log(`Packaged update evidence: ${dir}`)
  const fixture=await makeFixture(dir)
  const appId=savedConfig?.appId ?? ('com.inspector.radiusbrowser.close-recovery-lab' +
    (reuse ? '' : `.${basename(dir).replace('packaged-close-update-','').toLowerCase()}`))
  const oldVersion='0.1.101-closetest.1',newVersion='0.1.101-closetest.2'
  const product='Radius Close Recovery Lab'
  const appDir=join(dir,'workspace/radius')
  if(!reuse) {
  await mkdir(appDir,{recursive:true})
  // Preserve pnpm's importer graph; a detached node_modules symlink makes
  // electron-builder fall back to an incomplete manual dependency traversal.
  for(const name of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml'])
    execFileSync('cp',[join(repo,name),join(dir,'workspace',name)])
  await symlink(join(repo,'node_modules'),join(dir,'workspace/node_modules'))
  execFileSync('cp',['-cR',join(radius,'out'),join(appDir,'out')])
  execFileSync('cp',[join(radius,'package.json'),join(appDir,'package.json')])
  for(const name of ['node_modules','resources','native','scripts','assets'])await symlink(join(radius,name),join(appDir,name))
  for(const name of ['packages','website','memories','release-kit'])await symlink(join(repo,name),join(dir,'workspace',name))
  const mainPath=join(appDir,'out/main/main.js')
  const original=await readFile(mainPath,'utf8')
  assert.equal(original.split('bundleId: "com.inspector.radiusbrowser"').length,2,'isolate the SDK ShipIt job identity')
  // Only this copied test bundle exposes the existing production controller.
  await writeFile(mainPath,original.replace('bundleId: "com.inspector.radiusbrowser"',`bundleId: ${JSON.stringify(appId)}`)+
    '\nglobalThis.__closeUpdateLab={autoUpdater,install:installBrowserShellUpdate,state:getBrowserShellUpdateState};\n')
  execFileSync('cp',[join(import.meta.dirname,'fixtures/packaged-update-lab-bootstrap.cjs'),join(appDir,'out/main/update-lab-bootstrap.cjs')])
  execFileSync('cp',[join(import.meta.dirname,'fixtures/packaged-update-lab-retry.cjs'),join(appDir,'out/main/packaged-update-lab-retry.cjs')])
  }
  let archive,archiveSize,sha512
  const server=createServer((req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname
    if(pathname.endsWith('.yml')) {
      res.setHeader('content-type','text/yaml')
      res.end(`version: ${newVersion}\nfiles:\n  - url: update.zip\n    sha512: ${sha512}\n    size: ${archiveSize}\npath: update.zip\nsha512: ${sha512}\nreleaseDate: '2026-11-21T23:00:00.000Z'\n`)
    }else if(pathname==='/update.zip' && archive){res.setHeader('content-length',archiveSize);createReadStream(archive).pipe(res)}
    else if(pathname.startsWith('/api/desktop-updates/')){req.resume();res.setHeader('content-type','application/json');res.end('{"ok":true}')}
    else if(pathname.startsWith('/page/')){res.setHeader('content-type','text/html');res.end('<title>Packaged update fixture</title><input value="draft">')}
    else{res.statusCode=404;res.end()}
  })
  await new Promise((r,reject)=>{server.once('error',reject);server.listen(savedConfig ? Number(new URL(savedConfig.feedUrl).port) : 0,'127.0.0.1',r)})
  const origin=`http://127.0.0.1:${server.address().port}`
  const config=savedConfig ?? {dir,appId,oldVersion,newVersion,interruptOwner:process.env.RADIUS_PACKAGED_CLOSE_FAULT==='1',feedUrl:origin,pageUrl:origin+'/page/',env:{
    HOME:fixture.home,CFFIXED_USER_HOME:fixture.home,RADIUS_HOME:fixture.radiusHome,CODEX_HOME:fixture.codexHome,
    BROWSER_SHELL_USER_DATA_DIR:fixture.profile,BSHELL_TEST_BRIDGE:'1',RADIUS_AUTH_BYPASS:'1',
    BROWSER_SHELL_SKIP_STARTUP_NUX:'1',BROWSER_SHELL_SKIP_QUIT_CONFIRMATION:'1',RADIUS_SPACES_STABLE_HOST:'1',
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION:'1',BROWSER_SHELL_KEEP_WINDOWS_HIDDEN:'1',RADIUS_CLOSE_TRACE:'1',
    RADIUS_STARTUP_DEBUG:'1',ELECTRON_WINDOW_CLOSE_TRACE:'1',RADIUS_BROWSER_DEBUG_UPDATES:'1',
    // The explicit local feed is authoritative for this lab; background
    // production policy checks must not race it or emit external test events.
    RELEASE_KIT_URL:origin,RELEASE_KIT_UPDATE_CHECKS_ENABLED:'false',
    ELECTRON_EARLY_REGISTER_SCHEMES:JSON.stringify([{scheme:'radius',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]),
    INSPECTOR_API_BASE_URL:'http://127.0.0.1:1',MAIN_VITE_INSPECTOR_API_BASE_URL:'http://127.0.0.1:1',
  }}
  const configPath=join(dir,'update-lab-config.json');if(!reuse)await json(configPath,config)
  const require=createRequire(join(radius,'package.json'))
  const YAML=require('yaml')
  const feedMetadata=YAML.stringify({provider:'generic',url:origin,updaterCacheDirName:`${appId}-updater`})
  const feedPath=join(dir,'app-update.yml');await writeFile(feedPath,feedMetadata)
  const base=YAML.parse(await readFile(join(radius,'electron-builder.yml'),'utf8'))
  const run=async(command,args,logPath,cwd=appDir,env=process.env)=>{
    const log=createWriteStream(logPath), child=spawn(command,args,{cwd,env,stdio:['ignore','pipe','pipe']})
    child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false})
    const code=await new Promise((accept,reject)=>{child.once('error',reject);child.once('close',accept)})
    await new Promise(r=>log.end(r));assert.equal(code,0,`${command} failed; ${logPath}`)
  }
  let child,exit,passed=false
  try {
    for(const version of reuse ? [] : [oldVersion,newVersion]) {
      const builder={...base,appId,productName:product,executableName:product,protocols:[],fileAssociations:[],npmRebuild:false,
        electronVersion:expectedElectron,
        publish:[{provider:'generic',url:origin,useMultipleRangeRequest:false}],
        electronDist:process.env.RADIUS_PACKAGED_ELECTRON_DIST || join(radius,'node_modules/electron/dist'),
        directories:{...base.directories,output:join(dir,version)},
        extraMetadata:{version,main:'out/main/update-lab-bootstrap.cjs',releaseKitUrl:origin,releaseKitUpdateChecksEnabled:false},
        extraResources:[...base.extraResources,{from:configPath,to:'update-lab-config.json'},{from:feedPath,to:'app-update.yml'}],
        mac:{...base.mac,notarize:false,extendInfo:{...base.mac.extendInfo,CFBundleDocumentTypes:[],UTImportedTypeDeclarations:[],
          LSEnvironment:{...base.mac.extendInfo.LSEnvironment,ELECTRON_EARLY_REGISTER_SCHEMES:config.env.ELECTRON_EARLY_REGISTER_SCHEMES}}}}
      for(const key of Object.keys(builder.mac).filter(k=>k.startsWith('helper') && k.endsWith('BundleId')))
        builder.mac[key]=builder.mac[key].replace('com.inspector.radiusbrowser',appId)
      const builderPath=join(dir,`builder-${version}.json`);await json(builderPath,builder)
      await run(join(radius,'node_modules/.bin/electron-builder'),['--projectDir',appDir,'--config',builderPath,'--mac','--arm64','--dir','--publish','never'],join(dir,`build-${version}.log`))
      const packaged=join(dir,version,'mac-arm64',product+'.app')
      execFileSync('codesign',['--verify','--deep','--strict',packaged])
      if(version===newVersion){
        archive=join(dir,'update.zip');await run('/usr/bin/ditto',['-c','-k','--sequesterRsrc','--keepParent',packaged,archive],join(dir,'zip.log'))
        archiveSize=(await stat(archive)).size
        const hash=createHash('sha512');for await(const chunk of createReadStream(archive))hash.update(chunk);sha512=hash.digest('base64')
      }
    }
    if(receiptPath)assert.equal(await readFile(receiptPath,'utf8'),receiptText,'native build must not change during packaging')
    if(reuse) {
      let repack=false
      for(const version of [oldVersion,newVersion]) {
        const packaged=join(dir,version,'mac-arm64',product+'.app')
        const target=join(packaged,'Contents/Resources/app-update.yml')
        if(await readFile(target,'utf8').catch(()=>null)!==feedMetadata) {
          // A --dir/--publish never build may omit updater cache metadata.
          // Changing resources requires resealing the actual signed bundle.
          const signature=spawnSync('codesign',['-d','--verbose=2',packaged],{encoding:'utf8'})
          const identity=signature.stderr.match(/^Authority=(Developer ID Application: .+)$/m)?.[1]
          assert(identity,'reuse requires an existing Developer ID signature')
          await writeFile(target,feedMetadata)
          await run('codesign',['--force','--sign',identity,'--preserve-metadata=entitlements,requirements,flags,runtime','--timestamp',packaged],join(dir,`reseal-${version}.log`))
          execFileSync('codesign',['--verify','--deep','--strict',packaged])
          repack=true
        }
      }
      if(repack) {
        await rename(join(dir,'update.zip'),join(dir,`update.previous-${Date.now()}.zip`))
        await run('/usr/bin/ditto',['-c','-k','--sequesterRsrc','--keepParent',join(dir,newVersion,'mac-arm64',product+'.app'),join(dir,'update.zip')],join(dir,'zip.log'))
      }
      archive=join(dir,'update.zip');archiveSize=(await stat(archive)).size
      const hash=createHash('sha512');for await(const chunk of createReadStream(archive))hash.update(chunk);sha512=hash.digest('base64')
    }
    const installed=join(dir,'installed',product+'.app');await mkdir(join(dir,'installed'))
    execFileSync('cp',['-cR',join(dir,oldVersion,'mac-arm64',product+'.app'),installed])
    const executable=join(installed,'Contents/MacOS',product)
    const launchEnv={PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,LANG:process.env.LANG,...config.env}
    // Prepare fake auth separately so the real pre-update main stays attached
    // to our stdout/stderr, including native ownership and close traces.
    await run(executable,['--prepare-auth-only'],join(dir,'prepare-auth.log'),appDir,launchEnv)
    const log=createWriteStream(join(dir,'initial-app.log'))
    child=spawn(executable,[],{stdio:['ignore','pipe','pipe'],env:launchEnv})
    child.stdout.pipe(log);child.stderr.pipe(log)
    child.once('exit',(code,signal)=>{exit={code,signal}})
    const result=await until('actual packaged update and restoration',async()=>{
      const failure=await readFile(join(dir,'failure.json'),'utf8').catch(()=>null)
      if(failure)return {failure}
      return readFile(join(dir,'result.json'),'utf8').then(JSON.parse).catch(()=>null)
    },240000)
    assert.equal(result.failure,undefined,result.failure)
    assert.equal(result.passed,true);assert.equal(result.version,newVersion);assert.notEqual(result.pid,child.pid)
    assert.equal(result.electron,expectedElectron,'the installed target must run the exact tested Electron lane')
    await until('relaunched app clean exit',async()=>{
      const events=(await readFile(join(dir,'packaged-events.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
      return events.some(e=>e.pid===result.pid && e.event==='quit' && e.code===0)
    },15000)
    // Electron's quit event precedes process teardown. Require actual natural
    // exit before verification/cleanup; allow bounded native teardown time.
    await until('relaunched process natural exit',()=>
      spawnSync('ps',['-p',String(result.pid),'-o','comm='],{encoding:'utf8'}).stdout.trim()!==executable,15000)
    await until('original main process exit',()=>exit,10000);assert.deepEqual(exit,{code:0,signal:null})
    const plist=execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleShortVersionString',join(installed,'Contents/Info.plist')],{encoding:'utf8'}).trim()
    assert.equal(plist,newVersion,'installation must replace the on-disk app')
    execFileSync('codesign',['--verify','--deep','--strict',installed])
    const events=(await readFile(join(dir,'packaged-events.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
    const original=events.find(e=>e.event==='seeded' && e.version===oldVersion)
    assert(original && original.pid!==result.pid)
    assert.equal(original.pid,child.pid)
    assert(events.some(e=>e.event==='quit' && e.pid===original.pid && e.code===0))
    await json(join(dir,'verified.json'),{...result,installedVersion:plist,originalPid:original.pid,initialLauncherExit:exit,appId,nativeBuildReceipt:receipt || null})
    passed=true
  } finally {
    // app.relaunch and ShipIt create processes that are not child.pid. Never
    // leave a failed, hidden fixture behind, and never target an unrelated PID.
    const events=await readFile(join(dir,'packaged-events.jsonl'),'utf8').then(s=>s.trim().split('\n').map(JSON.parse)).catch(()=>[])
    const boots=events.filter(e=>e.event==='boot' && Number.isSafeInteger(e.pid) && e.executable.startsWith(join(dir,'installed')+'/'))
    const owned=entry=>spawnSync('ps',['-p',String(entry.pid),'-o','comm='],{encoding:'utf8'}).stdout.trim()===entry.executable
    const forced=[]
    for(const entry of boots) {
      for(let i=0;i<30 && owned(entry);i++)await new Promise(r=>setTimeout(r,100))
      if(!owned(entry))continue
      forced.push(entry.pid);process.kill(entry.pid,'SIGTERM')
      for(let i=0;i<30 && owned(entry);i++)await new Promise(r=>setTimeout(r,100))
      if(owned(entry))process.kill(entry.pid,'SIGKILL')
    }
    if(child && !exit)child.kill('SIGTERM')
    await json(join(dir,'cleanup.json'),{forcedPids:forced})
    await new Promise(r=>server.close(r))
    if(passed)assert.deepEqual(forced,[],'forced cleanup cannot count as a packaged update pass')
  }
})
