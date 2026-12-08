#!/usr/bin/env node
// Fail if any transpiled sibling under <srcDir> is out of sync with git after
// `build:siblings` ran: modified, newly untracked, or deleted .js/.jsx. This
// enforces full coverage — every source has an up-to-date committed sibling.
//
// Usage: node tools/scripts/assert-siblings-synced.mjs <srcDir>
import { execFileSync } from 'node:child_process'

const srcDir = process.argv[2] ?? 'src'
const out = execFileSync('git', ['status', '--porcelain', '--', srcDir], { encoding: 'utf8' })
const offenders = out
  .split('\n')
  .filter(Boolean)
  // porcelain line: "XY path" (rename shows "old -> new"); keep .js/.jsx paths.
  .map((line) => line.slice(3).replace(/^.* -> /, '').trim())
  .filter((path) => /\.(jsx|js)$/.test(path))

if (offenders.length > 0) {
  console.error('Transpiled siblings are out of sync with their sources.')
  console.error('Run `pnpm build:siblings` in this package and commit the result.\n')
  console.error(offenders.join('\n'))
  process.exit(1)
}
console.log('transpiled siblings in sync')
