// Fails when the host preload object (src/preload/lib/browser-shell.ts) drifts
// from the `window.browserShell` declaration in src/renderer/global.d.ts.
// The wider tree still has unrelated type errors, so only diagnostics in the
// contract file count.
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const radiusRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tscPath = resolve(radiusRoot, 'node_modules/typescript/bin/tsc')
const contractFile = 'test/types/browser-shell-contract.ts'

const result = spawnSync(
  process.execPath,
  [tscPath, '-p', 'tsconfig.browser-shell-contract.json', '--noEmit', '--pretty', 'false'],
  { cwd: radiusRoot, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
)
if (result.error) throw result.error

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
// Syntax errors (TS1xxx) anywhere would silently weaken the inferred preload
// type, so they count too.
const contractDiagnostics = output
  .split(/\r?\n/)
  .filter((line) => line.includes('error TS') && (
    line.replaceAll('\\', '/').startsWith(contractFile) || /error TS1\d{3}:/.test(line)
  ))

if (contractDiagnostics.length > 0) {
  console.error(contractDiagnostics.join('\n'))
  console.error('\nwindow.browserShell no longer matches the host preload. Update src/renderer/global.d.ts or the preload.')
  process.exit(1)
}
if (!output.includes('error TS') && result.status !== 0) {
  console.error(output)
  process.exit(result.status ?? 1)
}
console.log('browserShell contract check passed.')
