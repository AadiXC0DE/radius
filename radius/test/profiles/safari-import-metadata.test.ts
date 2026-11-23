import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseSafariExportFiles, readSafariExport } from '../../src/main/features/profiles/import/safari-import-export'
import { inspectSafariJsonType, safariJsonDataType } from '../../src/main/features/profiles/import/safari-json-metadata'
import type { SafariExportFile } from '../../src/main/features/profiles/import/safari-import-files'
import { scratch } from './fixtures/import-corpus'

const row = { url: 'https://fixture.test/', time_usec: 1700000000000000 }
const classify = (text: string): string | undefined => safariJsonDataType(Buffer.from(text))
const history = (name = 'Work') => JSON.stringify({ metadata: { data_type: 'history', profile_id: name, profile_name: name }, history: [row] })

test('Safari metadata inspection handles ordering, whitespace, BOM, escaped keys and nested payloads', () => {
  for (const text of [history(), `\uFEFF \n${history()}`, JSON.stringify({ history: [{ text: '\\" , } "metadata" : null', nested: [true, false, null, -1.25e30, {}] }], metadata: { data_type: 'history' } }),
    '{"meta\\u0064ata":{"data\\u005ftype":"hist\\u006fry"},"history":[]}']) assert.equal(classify(text), 'history')
  assert.equal(classify('{"history":[{"metadata":{"data_type":"payment_cards"}}]}'), undefined)
  assert.equal(classify('{"metadata":{"profile_name":"data_type:history"}}'), undefined)
})

test('Safari metadata inspection rejects malformed, ambiguous and excessively nested JSON', () => {
  const valid = history()
  for (const text of ['[]', 'null', '{} trailing', '{"metadata":null}', '{"metadata":{"data_type":1}}',
    '{"metadata":{"data_type":"history","data_type":"payment_cards"}}',
    '{"metadata":{"data_type":"history"},"metadata":{"data_type":"payment_cards"}}',
    '{"metadata":{"data_type":"history"},"history":[01]}', '{"history":[1e]}', '{"history":[true,]}', '{"history": "\\x20"}',
    `{"history":${'['.repeat(66)}0${']'.repeat(66)}}`, ...Array.from({ length: valid.length }, (_, n) => valid.slice(0, n))]) {
    assert.throws(() => classify(text), /Malformed/, text)
  }
})

test('Safari metadata inspection releases source buffers on success and failure', () => {
  for (const text of [history(), '{bad']) {
    const buffer = Buffer.from(text)
    if (text === '{bad') assert.throws(() => inspectSafariJsonType(() => buffer))
    else assert.equal(inspectSafariJsonType(() => buffer), 'history')
    assert.ok(buffer.every(byte => byte === 0))
  }
})

test('Safari unknown filenames inspect only metadata; disabled/unsupported payload readers never run', () => {
  const reads: string[] = [], inspected: string[] = []
  function file(name: string, type: string, payload: string): SafariExportFile {
    return { name, inspectJsonType: () => { inspected.push(name); return classify(payload) }, read: () => { reads.push(type); return Buffer.from(payload) } }
  }
  const entries = [file('Verlauf.json', 'history', history()),
    file('Zahlungskarten.json', 'cards', '{"payment_cards":[{"card_number":"SYNTHETIC-DO-NOT-PARSE"}],"metadata":{"data_type":"payment_cards"}}'),
    file('Tabs-fr.json', 'tabs', '{"metadata":{"data_type":"tabs"},"SessionWindows":[]}')]
  const data = parseSafariExportFiles(entries, { sourceId: 'fixture', stores: { history: true, creditCards: true } })
  assert.equal(inspected.length, 3)
  assert.deepEqual(reads, ['history'])
  assert.deepEqual(data.profiles.flatMap(p => p.history.map(v => v.url)), ['https://fixture.test/'])
  assert.ok(data.warnings.some(w => w.kind === 'creditCards' && w.code === 'unsupported'))
})

test('Safari bookmarks-only consent does not inspect JSON, CSV, or known card payloads', () => {
  let touches = 0
  const entries: SafariExportFile[] = ['Verlauf.json', 'Passwords.csv', 'PaymentCards.json'].map(name => ({ name,
    inspectJsonType: () => { touches++; return 'history' }, read: () => { touches++; return Buffer.alloc(0) },
  }))
  entries.push({ name: 'Bookmarks.html', read: () => Buffer.from('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL></DL>') })
  parseSafariExportFiles(entries, { sourceId: 'fixture', stores: { bookmarks: true } })
  assert.equal(touches, 0)
})

test('Safari malformed or unsupported metadata never opens an unknown payload', () => {
  let reads = 0
  for (const inspectJsonType of [() => 'passwords', () => { throw new Error('bad metadata') }, () => undefined]) {
    const data = parseSafariExportFiles([
      { name: 'History.json', read: () => Buffer.from(history()) },
      { name: 'unknown.json', inspectJsonType, read: () => { reads++; return Buffer.from('{}') } },
    ], { sourceId: 'fixture', stores: { history: true } })
    assert.equal(data.profiles.length, 1)
    assert.ok(data.warnings.some(w => w.code === 'unreadable' || w.code === 'unsupported'))
  }
  assert.equal(reads, 0)
})

test('Safari metadata/payload kind changes are rejected rather than imported into another category', () => {
  const data = parseSafariExportFiles([{ name: 'unknown.json', inspectJsonType: () => 'history', read: () => Buffer.from('{"metadata":{"data_type":"tabs"},"SessionWindows":[]}') }],
    { sourceId: 'fixture', stores: { history: true, tabs: true } })
  assert.equal(data.profiles.length, 0)
  assert.ok(data.warnings.some(w => w.code === 'unreadable'))
})

test('Safari localized directory exports preserve record order and explicit profile separation', t => {
  const root = scratch(t)
  for (const owner of ['Personal', 'Work']) {
    mkdirSync(join(root, owner))
    writeFileSync(join(root, owner, 'Verlauf.json'), history(owner))
    writeFileSync(join(root, owner, 'Erweiterungen.json'), JSON.stringify({ metadata: { data_type: 'extensions', profile_id: owner }, extensions: [{ display_name: `${owner} extension` }] }))
  }
  const data = readSafariExport({ sourcePath: root, stores: { history: true, extensions: true } })
  assert.equal(data.profiles.length, 2)
  assert.deepEqual(data.profiles.map(p => [p.history.length, p.extensions]), [[1, ['Personal extension']], [1, ['Work extension']]])
  assert.equal(new Set(data.profiles.map(p => p.sourceId)).size, 2)
})
