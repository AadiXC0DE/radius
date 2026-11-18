#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const radius = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(resolve(radius, 'package.json'))
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
export const defaultOutputPath = resolve(radius, 'native/macos-settings/build/Release/TerminalPreview.html')

/** One inline IIFE and verified inline WASM; no eval, module fetch, CDN or font request. */
export async function buildNuxTerminalHtml() {
  const artifact = await readFile(resolve(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  const result = await build({
    absWorkingDir: radius, bundle: true, write: false, metafile: true,
    platform: 'browser', format: 'iife', target: 'safari16', tsconfig: 'tsconfig.web.json',
    legalComments: 'none', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'self-contained-ghostty', setup(builder) {
      builder.onResolve({ filter: /ghostty-vt\.wasm\?url&inline$/ }, () => ({ path: 'ghostty', namespace: 'nux-wasm' }))
      builder.onLoad({ filter: /.*/, namespace: 'nux-wasm' }, () => ({
        contents: `export default ${JSON.stringify(`data:application/wasm;base64,${artifact.toString('base64')}`)}`,
        loader: 'js',
      }))
    } }],
    stdin: { resolveDir: radius, sourcefile: 'passive-nux-terminal-entry.ts', contents: `
      import { mountPassiveNuxTerminal, passiveNuxTerminalAppearance } from './src/renderer/features/terminal/passive-nux-terminal';
      void mountPassiveNuxTerminal(document.getElementById('terminal'), passiveNuxTerminalAppearance(document)).catch(() => {});
    ` },
  })
  if (Object.values(result.metafile.outputs).some(output => output.imports.length)) {
    throw new Error('Passive terminal must not have external imports')
  }
  // Hash the HTML-safe script bytes, not the unescaped bundle. This allows only
  // our script and WASM compilation; JavaScript eval and all requests stay denied.
  const script = result.outputFiles[0].text.replaceAll('</script', '<\\/script')
  const hash = createHash('sha256').update(script).digest('base64')
  const csp = `default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'`
  const html = `<!doctype html>
<html data-radius-theme="light" data-radius-terminal-ready="false" data-nux-terminal-state="loading"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>RadiusTerminalLoading</title>
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#fff}[data-radius-theme="dark"],html[data-radius-theme="dark"] body,body.dark{background:#0a0a0a}#terminal{position:absolute;inset:8px 12px;overflow:hidden;outline:none;pointer-events:none;user-select:none;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#737373}</style>
</head><body class=""><div id="terminal" inert></div><script>${script}</script></body></html>`
  return { html, metafile: result.metafile }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 3) throw new Error('Usage: build-nux-terminal.mjs [output.html]')
  const output = resolve(process.argv[2] ?? defaultOutputPath)
  const { html } = await buildNuxTerminalHtml()
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, html)
  console.log(`Built passive Ghostty terminal: ${output}`)
}
