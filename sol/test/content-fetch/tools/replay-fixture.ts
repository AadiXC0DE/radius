/**
 * Replay runner — feeds a fixture's `raw.html` through the routed
 * extractor (or a forced one) and either diffs against `golden.md` or
 * regenerates it.
 *
 * Usage:
 *   node --experimental-strip-types test/content-fetch/tools/replay-fixture.ts <name> [--write-golden] [--extractor=<name>]
 *
 * Wired by `scripts/tab-context/replay-fixture.sh` and `update-golden.sh`.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'

import {
  fetchTabAttachmentFromHTML,
  pickExtractor,
  setRendererTransport,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import { siteExtractFromHTML } from '../../../src/main/lib/content-fetch/extractors/site-extractor-factory.ts'
import { findScrapingRule } from '../../../src/main/lib/content-fetch/html-scraping-rules-provider.ts'
import '../../../src/main/lib/content-fetch/extractors/index.ts'

interface FixtureMetadata {
  fixtureName: string
  url: string | null
  status: string
  matchedExtractor: string | null
  capturedAt: string | null
  notes?: string
}

const FIXTURE_DIR = path.resolve(import.meta.dirname, '..', 'fixtures')

async function readFixture(name: string): Promise<{
  metadata: FixtureMetadata
  rawHtml: string | null
  golden: string | null
  fixturePath: string
}> {
  const fixturePath = path.join(FIXTURE_DIR, name)
  const metaJson = await fs.readFile(path.join(fixturePath, 'metadata.json'), 'utf8')
  const metadata = JSON.parse(metaJson) as FixtureMetadata
  let rawHtml: string | null = null
  let golden: string | null = null
  try {
    rawHtml = await fs.readFile(path.join(fixturePath, 'raw.html'), 'utf8')
  } catch {
    // raw missing — stub fixture
  }
  try {
    golden = await fs.readFile(path.join(fixturePath, 'golden.md'), 'utf8')
  } catch {
    // golden missing — first run
  }
  return { metadata, rawHtml, golden, fixturePath }
}

async function writeFile(target: string, body: string): Promise<void> {
  await fs.writeFile(target, body, 'utf8')
}

function diffStrings(a: string, b: string): string {
  const aLines = a.split('\n')
  const bLines = b.split('\n')
  const max = Math.max(aLines.length, bLines.length)
  const out: string[] = []
  for (let i = 0; i < max; i += 1) {
    if (aLines[i] === bLines[i]) continue
    out.push(`L${i + 1}: -${JSON.stringify(aLines[i] ?? '')}`)
    out.push(`L${i + 1}: +${JSON.stringify(bLines[i] ?? '')}`)
    if (out.length >= 30) {
      out.push('... (additional differences truncated)')
      break
    }
  }
  return out.join('\n')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const name = args[0]
  if (!name) {
    console.error('[tab-context] usage: replay-fixture.ts <name> [--write-golden] [--extractor=<name>]')
    process.exit(2)
  }
  const writeGolden = args.includes('--write-golden')
  const forceExtractorArg = args.find((a) => a.startsWith('--extractor='))
  const forceExtractor = forceExtractorArg ? forceExtractorArg.slice('--extractor='.length) : undefined

  const { metadata, rawHtml, golden, fixturePath } = await readFixture(name)
  if (!rawHtml) {
    console.error(`[tab-context] fixture "${name}" has no raw.html — record one first`)
    console.error(`[tab-context]   scripts/tab-context/record-fixture.sh ${metadata.url ?? '<url>'} ${name}`)
    process.exit(2)
  }

  const url = metadata.url ?? ''
  setRendererTransport(null) // tests should never dispatch to a renderer

  // Route: explicit extractor wins; else rule-based site extractor; else generic.
  let markdown: string
  let methods: string[]
  if (forceExtractor) {
    const rule = findScrapingRule(url) ?? undefined
    if (rule && forceExtractor !== 'generic') {
      const out = siteExtractFromHTML(rule, rawHtml, url, undefined)
      markdown = out.markdown
      methods = [forceExtractor, `rule:${rule.name}@v${rule.version}`]
    } else {
      const result = fetchTabAttachmentFromHTML(
        { kind: 'browser-tab', tabId: `fixture:${name}`, tabIds: [`fixture:${name}`], url },
        rawHtml,
      )
      markdown = result.fetched.webContent
      methods = ['generic-from-html']
    }
  } else {
    const matched = pickExtractor(url)
    const matchedName = matched?.name ?? 'generic'
    const rule = findScrapingRule(url)
    if (rule) {
      const out = siteExtractFromHTML(rule, rawHtml, url, undefined)
      markdown = out.markdown
      methods = [matchedName, `rule:${rule.name}@v${rule.version}`]
    } else {
      const result = fetchTabAttachmentFromHTML(
        { kind: 'browser-tab', tabId: `fixture:${name}`, tabIds: [`fixture:${name}`], url },
        rawHtml,
      )
      markdown = result.fetched.webContent
      methods = ['generic-from-html']
    }
  }

  console.log(`[tab-context] fixture=${name} extractor=${methods.join(',')} bytes=${markdown.length}`)

  if (writeGolden) {
    await writeFile(path.join(fixturePath, 'golden.md'), markdown)
    console.log(`[tab-context] wrote golden.md (${markdown.length} bytes)`)
    return
  }

  if (!golden) {
    console.log(`[tab-context] no golden.md to diff against; pass --write-golden to seed it`)
    console.log('---begin output---')
    console.log(markdown)
    console.log('---end output---')
    return
  }

  if (golden === markdown) {
    console.log(`[tab-context] OK ${name}: golden matches`)
    return
  }
  console.error(`[tab-context] DIFF in fixture ${name}:`)
  console.error(diffStrings(golden, markdown))
  process.exit(1)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
