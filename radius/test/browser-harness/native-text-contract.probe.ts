// Bundle for Electron with keepNames:false, packages:external and tsconfig.test.json.
// Run with --use-mock-keychain and an isolated --user-data-dir. No window is shown.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { writeFile } from 'node:fs/promises'
import { app, BrowserWindow } from 'electron'
import { createBrowserRunLocator } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'
import { createVerifyFacade, type BrowserRunVerificationEntry } from '../../src/main/features/browser-harness/user-runtime/facades/verify.ts'
import { releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'
import type { LocatorTextCapture } from '../../src/main/features/browser-harness/page-session/text-capture.ts'

type TextLocator = {
  innerText(): Promise<string>
  textContent(): Promise<string>
  allInnerTexts(): Promise<string[]>
  allTextContents(): Promise<string[]>
  textSnapshot(): Promise<LocatorTextCapture>
}
const markup = `<!doctype html><style>.line{display:block}.hidden{display:none}</style>
<main>2833 Ocean Parkway, Unit 2C\n\u00a0 is   available for rent</main>
<article id="card"><span class="line">2</span><span class="line">2</span><span class="line">Bedrooms</span><span class="line">3</span><span class="line">3</span><span class="line">Bathrooms</span><span class="hidden">Hidden duplicate</span></article>
<pre id="long">${'x'.repeat(40_000)}\nListing price: $3,395.\n${'z'.repeat(8_000)}</pre>
<div id="empty"><span hidden>hidden content</span></div>`
const checks: string[] = []
const ledger: BrowserRunVerificationEntry[] = []
const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(markup) })
let win: BrowserWindow | undefined
const watchdog = setTimeout(() => { console.error('Native text-contract probe timed out'); app.exit(1) }, 45_000)

async function run() {
  await app.whenReady()
  app.dock?.hide()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } })
  await win.loadURL(`http://127.0.0.1:${address.port}`)
  const wc = win.webContents
  const locator = (value: string) => createBrowserRunLocator(wc, { kind: 'css', value }) as unknown as TextLocator
  const facade = createVerifyFacade({ wc, captureScreenshot: async () => ({}), compactObserve: async () => ({ url: wc.getURL() }), recordCheckpoint: entry => ledger.push(entry) })
  const expect = (value: TextLocator) => facade.expect(value, { timeout: 0 })

  const rental = await expect(locator('main')).toContainText('2833 Ocean Parkway, Unit 2C is available for rent')
  assert.equal(rental.ok, true)
  assert.match(rental.textComparison!.rawActual.value, /\n\u00a0/)
  checks.push('Compass rental sentence: unchanged expected string passes')

  const card = locator('#card')
  const snapshot = await card.textSnapshot()
  assert.equal(snapshot.innerText, await wc.executeJavaScript('document.querySelector("#card").innerText'))
  assert.equal(snapshot.textContent, await wc.executeJavaScript('document.querySelector("#card").textContent'))
  assert.equal(await card.innerText(), snapshot.innerText)
  assert.equal(await card.textContent(), snapshot.textContent)
  assert.deepEqual(await card.allInnerTexts(), [snapshot.innerText])
  assert.deepEqual(await card.allTextContents(), [snapshot.textContent])
  assert.ok(snapshot.evidence?.identity?.ref)
  checks.push('Public reads and combined snapshot equal native DOM/rendered values')

  const cardChecks = []
  for (const text of ['2\n2\nBedrooms', '3\n3\nBathrooms']) {
    assert.equal((await expect(card).toContainText(text)).ok, false)
    const rendered = await expect(card).toContainText(text, { useInnerText: true })
    assert.equal(rendered.ok, true)
    cardChecks.push(rendered)
  }
  checks.push('Compass bedroom/bathroom assertions pass with explicit rendered mode; DOM mismatch stays false')
  assert.equal((await expect(card).toContainText('Hidden duplicate', { useInnerText: true })).ok, false)
  assert.equal((await expect(card).toContainText('Hidden duplicate')).ok, true)
  assert.equal(await locator('#empty').innerText(), '')
  checks.push('Hidden duplicates and empty rendered text are not replaced by DOM content')

  const long = locator('#long')
  assert.ok((await long.innerText()).length > 40_000)
  const longCheck = await expect(long).toContainText('Listing price: $3,395.')
  assert.equal(longCheck.ok, true)
  assert.ok(longCheck.textComparison!.actual.start > 30_000)
  checks.push('Matching uses complete text beyond the old clipping limits')
  assert.throws(() => expect(card).toContainText('Bedrooms', { force: true } as never), /Unsupported text assertion option/)
  assert.equal((await expect(locator('#missing')).not.toContainText('anything')).ok, false)
  checks.push('Unsupported options throw; a missing element cannot pass a negated assertion')

  const checkpoint = await facade.checkpoint({ claim: 'Compass text contract regression', assert: [rental, ...cardChecks, longCheck] })
  assert.equal(checkpoint.ok, true)
  for (const assertion of ledger[0].assertions) {
    const evidence = JSON.parse(assertion.evidenceJson!)
    assert.equal(evidence.text, assertion.actual)
    assert.deepEqual(evidence.comparison, assertion.textComparison)
  }
  checks.push('Checkpoint evidence and verdict retain the same captured comparison')
  const report = { ok: true, electron: process.versions.electron, checks, ledger }
  if (process.env.TEXT_CONTRACT_REPORT) await writeFile(process.env.TEXT_CONTRACT_REPORT, JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ ok: true, checks }))
}

run().then(() => cleanup(0), error => { console.error(error); cleanup(1) })
function cleanup(code: number) {
  clearTimeout(watchdog)
  if (win) { releaseBrowserPageSession(win.webContents); win.destroy() }
  server.close()
  app.exit(code)
}
