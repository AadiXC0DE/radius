import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createNuxImportResultPage } from '../../src/main/features/nux/nux-import-result-page'

test('result page waits for an explicit current action without a native modal', async () => {
  const page=createNuxImportResultPage()
  let id=''
  const result=page.show(value => { id=value; return true })
  assert.equal(page.choose('stale', 'continue'),false)
  assert.equal(page.choose(id,'continue'),true)
  assert.equal(page.choose(id,'choose-source'),false)
  assert.equal(await result,'continue')
})
test('close, failed presentation and replacement never silently continue',async()=>{
  const page=createNuxImportResultPage()
  const first=page.show(()=>true)
  const second=page.show(()=>true)
  assert.equal(await first,'choose-source')
  page.cancel()
  assert.equal(await second,'choose-source')
  assert.equal(await page.show(()=>false),'choose-source')
})

test('all legacy native result snapshots go directly to appearance without emitting a result decision', () => {
  const source=readFileSync(new URL('../../native/macos-settings/src/controllers/nux/nux_settings_import_result.inc.mm',import.meta.url),'utf8')
  const alias=source.slice(source.indexOf('- (void)renderSettingsImportResultScene'),source.indexOf('- (void)chooseNuxImportResult'))
  assert.match(alias,/renderSettingsAppearanceScene/)
  assert.match(alias,/self\.currentSceneContainer\.superview != self\.sceneView/)
  assert.doesNotMatch(alias,/EmitNux|chooseNuxImportResult|self\.configuration\s*=/)
  assert.doesNotMatch(alias,/status|settingsPageForPhase|placePrimaryButton/)
  assert.doesNotMatch(source,/Import complete|Some items couldn’t be imported|Import cancelled|Import couldn’t finish/)
  assert.match(source,/if\(!\[self\.phase isEqual:@"import-result"\]\|\|!sender\.enabled\)return;/)
  assert.match(source,/if\(!resultId\.length/)
  assert.match(source,/@"resultId":resultId/)
})
