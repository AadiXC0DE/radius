// node:test reporter that records each test file's wall time (process start
// included) and its slowest test into RADIUS_TEST_TIMINGS_FILE, for CI shard
// balancing (scripts/lib/ci-timings.mjs). Use it next to the real reporter:
//   --test-reporter=tap --test-reporter-destination=stdout
//   --test-reporter=./scripts/lib/test-file-timing-reporter.mjs --test-reporter-destination=/dev/null
// The file is rewritten after every finished test file (merged with what is
// already there), so a run killed by its time budget keeps the finished files.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const radiusRoot = path.resolve(import.meta.dirname, '../..')

export default async function* fileTimingReporter(source) {
  const target = process.env.RADIUS_TEST_TIMINGS_FILE
  const slowest = new Map()
  for await (const event of source) {
    const file = event.data?.file
    if (!target || !file || !['test:complete', 'test:pass', 'test:fail'].includes(event.type)) continue
    const ms = event.data.details?.duration_ms ?? 0
    // The runner reports each file as a top-level test named by the path it
    // was given (relative to the cwd); data.file is absolute.
    const isFile = event.data.nesting === 0 && path.resolve(event.data.name) === file
    if (event.type === 'test:complete' && isFile) {
      const timings = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {}
      timings[path.relative(radiusRoot, file)] = {
        seconds: Math.round(ms / 100) / 10,
        slowestTestSeconds: Math.round((slowest.get(file) ?? 0) / 100) / 10,
        passed: event.data.details?.passed !== false,
      }
      writeFileSync(target, `${JSON.stringify(timings, null, 2)}\n`)
    } else if (!isFile && ms > (slowest.get(file) ?? 0)) {
      slowest.set(file, ms)
    }
  }
  yield ''
}
