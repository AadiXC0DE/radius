import assert from 'node:assert/strict'
import test from 'node:test'
import { SettingsImportFlow } from '../../src/main/features/settings/import-data/flow'
import { arrangeSettingsImports } from '../../src/main/features/settings/import-data/presentation'
import { settingsImportSection } from '../../src/shared/settings/import-presentation'
import { importSources } from '../../src/shared/settings/import-data'
import type { NativeSettingsPaneSnapshot, SettingsSectionId } from '../../src/shared/settings/types'

function fixture() {
  let fileChoices=0, imports=0
  const flow=new SettingsImportFlow({
    discover:async()=>[],import:async()=>{imports++;return {label:'Synthetic',count:0,warnings:[]}},
    chooseFile:async()=>{fileChoices++;return undefined},trash:async()=>{},openSafari:async()=>{},
    exportBookmarks:async()=>false,destinations:()=>[{id:'personal',name:'Personal'}],refresh:()=>{},
  })
  const panes=Object.fromEntries(['general','spaces','profiles','extensions','autofill'].map(id=>[id,{
    id,rows:[],label:id,title:id,toolbarLabel:id,toolbarIcon:'gearshape',kind:'rows',
  }])) as Record<SettingsSectionId,NativeSettingsPaneSnapshot>
  return {flow,panes,counters:()=>({fileChoices,imports})}
}

test('General owns password import without requiring or reintroducing the Passwords pane',()=>{
  const {flow,panes}=fixture()
  arrangeSettingsImports(panes,flow)
  assert.equal(panes.passwords,undefined)
  const row=panes.general.rows!.find(row=>row.id==='import-passwords')!
  assert.ok(row)
  assert.deepEqual(row.menuOptions!.slice(1).map(item=>item.id),importSources('passwords'))
  assert(panes.profiles.listRows!.some(row=>row.actionPayload?.type==='import-chrome-profile'))
})

test('password source selection, file cancellation and Back retain an available General parent',async()=>{
  const {flow,counters}=fixture()
  await flow.handle({type:'import-data',operation:'source',kind:'passwords',source:'password-file'})
  assert.equal(flow.snapshot().parentPaneId,'general')
  assert.equal(flow.stage,'file')
  assert.deepEqual(counters(),{fileChoices:1,imports:0})
  await flow.handle({type:'import-data',operation:'file'})
  assert.equal(flow.stage,'file');assert.equal(flow.file,undefined)
  assert.deepEqual(counters(),{fileChoices:2,imports:0})
  await flow.handle({type:'import-data',operation:'back'})
  assert.equal(settingsImportSection(flow.kind),'general')
})
