#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { log } from 'node:console'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const radius=resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const require=createRequire(resolve(radius,'package.json'))
const { build }=await import(pathToFileURL(require.resolve('vite')).href)
const { default:tailwindcss }=await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const ts=require('typescript')
const aliasSource=await readFile(resolve(radius,'build/radius-vite-aliases.ts'),'utf8')
const aliasJS=ts.transpileModule(aliasSource,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
const { buildRadiusViteAliases,RADIUS_VITE_DEDUPE,RADIUS_VITE_RESOLVE_EXTENSIONS }=await import('data:text/javascript;base64,'+Buffer.from(aliasJS).toString('base64'))

export async function buildNuxChatHtml() {
  const result=await build({configFile:false,root:radius,logLevel:'warn',
    resolve:{alias:buildRadiusViteAliases({rootDir:radius,packagesDir:resolve(radius,'../packages'),stubsDir:resolve(radius,'src/renderer/shared/inspector-stubs')}),dedupe:[...RADIUS_VITE_DEDUPE],extensions:[...RADIUS_VITE_RESOLVE_EXTENSIONS]},
    plugins:[tailwindcss()],esbuild:{jsx:'automatic'},define:{'process.env.NODE_ENV':JSON.stringify('production')},
    build:{write:false,minify:'esbuild',target:'safari16',assetsInlineLimit:100000000,cssCodeSplit:false,
      lib:{entry:resolve(radius,'src/renderer/features/chat/preview/passive-nux-chat.tsx'),name:'RadiusNuxChat',formats:['iife']},
      rollupOptions:{output:{inlineDynamicImports:true},onwarn(warning,warn){
        if(warning.code==='MODULE_LEVEL_DIRECTIVE'&&warning.message.includes('use client'))return
        warn(warning)
      }}},
  })
  const output=(Array.isArray(result)?result[0]:result).output
  const scripts=output.filter(item=>item.type==='chunk')
  if(scripts.length!==1||scripts[0].imports.length||scripts[0].dynamicImports.length)throw new Error('Chat preview must be self contained')
  // Shared controls read favorites/resubmit preferences. In this fixed tutorial
  // document those reads always return empty defaults and writes are discarded;
  // never consult even WebKit's ephemeral origin store.
  const bootstrap=`Object.defineProperty(window,'localStorage',{configurable:false,value:Object.freeze({length:0,key:function(){return null},getItem:function(){return null},setItem:function(){},removeItem:function(){},clear:function(){}})});\nwindow.addEventListener('error',function(event){document.documentElement.dataset.nuxChatState='error';document.documentElement.dataset.nuxChatError=event.message;document.title='RadiusChatFailed'});\n`
  const script=(bootstrap+scripts[0].code).replaceAll('</script','<\\/script')
  const css=output.filter(item=>item.type==='asset'&&item.fileName.endsWith('.css')).map(item=>String(item.source)).join('\n')
  if(!css.length)throw new Error('Production chat styles missing')
  const hash=createHash('sha256').update(script).digest('base64')
  const csp=`default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:; font-src data:; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`
  const html=`<!doctype html><html data-radius-theme="light" data-radius-chat-state="working" data-nux-chat-state="loading"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RadiusChatLoading</title><style>${css}</style><style>html,body,#nux-chat{margin:0;width:100%;height:100%;overflow:hidden}#nux-chat{pointer-events:none;user-select:none}#nux-chat *:not(.streaming-token){animation:none!important;transition:none!important}</style></head><body><div id="nux-chat" inert></div><script>${script}</script></body></html>`
  // Rollup also lists fully tree-shaken imports. Audit code actually emitted
  // into the preview, not unreachable host imports from shared UI barrels.
  return {html,modules:Object.entries(scripts[0].modules).filter(([,module])=>module.renderedLength>0).map(([path])=>path)}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const output=resolve(process.argv[2]??resolve(radius,'native/macos-settings/build/Release/ChatPreview.html'))
  const {html}=await buildNuxChatHtml();await mkdir(dirname(output),{recursive:true});await writeFile(output,html)
  log(`Built production chat preview: ${output}`)
}
