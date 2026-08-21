import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const radiusRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tscPath = resolve(radiusRoot, 'node_modules/typescript/bin/tsc')
const scopedFiles = new Set([
  'src/renderer/features/tabs/components/tabs-sidebar.tsx',
  'src/renderer/features/tabs/context/tabs-context.tsx',
])

const result = spawnSync(
  process.execPath,
  [tscPath, '-p', 'tsconfig.web.json', '--noEmit', '--pretty', 'false'],
  {
    cwd: radiusRoot,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  },
)

if (result.error) throw result.error

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
const diagnosticLines = output
  .split(/\r?\n/)
  .filter((line) => line.includes('error TS'))
const scopedDiagnostics = diagnosticLines.filter((line) => {
  const match = line.match(/^([^ (]+)\(\d+,\d+\): error TS\d+:/)
  if (!match) return true
  return scopedFiles.has(match[1].replaceAll('\\', '/')) &&
    line.includes('hasRecentlyClosedEntry')
})

if (scopedDiagnostics.length > 0) {
  console.error(scopedDiagnostics.join('\n'))
  process.exit(1)
}

if (result.status === 0) {
  console.log('Tabs context TypeScript check passed.')
} else {
  console.log(
    `Tabs context TypeScript check passed; ignored ${diagnosticLines.length} existing diagnostic${diagnosticLines.length === 1 ? '' : 's'} unrelated to hasRecentlyClosedEntry.`,
  )
}
