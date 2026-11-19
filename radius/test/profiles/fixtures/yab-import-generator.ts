// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Serafim Korablev. See the retained upstream NOTICE.
// Adapted from Yab 5a9b57a94cdfbc9bb181b8bab26c1f0611ddf245, Tests/FastTests/
// ArcImportSpaceTests.swift, ArcSidebarTests.swift, BrowserImportTests.swift,
// FirefoxImportTests.swift, SafariImportTests.swift and DiaProfilesTests.swift.
// See upstream-import/yab/{LICENSE,NOTICE} and original tests retained there.
// Radius changes: TypeScript generators, explicit scratch root, independent ZIP
// encoding, complete Firefox visit schema, no Yab UI runtime or personal data.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fixturePath } from './import-corpus'

type Json = Record<string, unknown>
export function writeFixture(root: string, path: string, data: string | Buffer): string {
  const destination = fixturePath(root, path)
  mkdirSync(dirname(destination), { recursive: true })
  writeFileSync(destination, data)
  return destination
}
const json = (root: string, path: string, data: unknown): string => writeFixture(root, path, JSON.stringify(data))
const profile = (name: string): Json => name === 'Default' ? { default: {} } : { custom: { _0: { directoryBasename: name } } }

/** Yab issue #1106: 12 favorites + 59 pinned descendants, three-deep folders,
 * a two-pane split, and equal-looking Spaces belonging to different accounts. */
export function yabArcSidebar(universeProfile = 'Profile 1', tag = 'fixture'): Json {
  const items: Json[] = []
  function add(id: string, parent: string | null, children: string[] = [], url?: string, title?: string, kind = 'itemContainer'): void {
    items.push({ id, parentID: parent, childrenIds: children, title: title ?? null, isUnread: false,
      data: url ? { tab: { savedURL: url, savedTitle: `Saved ${url}`, savedMuteStatus: 'allowAudio' } } : { [kind]: {} } })
  }
  const range = (first: number, last: number): number[] => Array.from({ length: last - first + 1 }, (_, n) => first + n)
  const page = (n: number): string => `https://${tag}-universe.test/page/${n}`
  add('u-fav', null, range(1, 12).map(n => `u-fav-${n}`))
  for (const n of range(1, 12)) add(`u-fav-${n}`, 'u-fav', [], `https://${tag}-fav.test/${n}`)
  const loose = range(1, 20).map(n => `u-t${n}`)
  for (const n of range(1, 20)) add(`u-t${n}`, 'u-pinned', [], page(n))
  add('u-f1', 'u-pinned', [...range(21, 30).map(n => `u-t${n}`), 'u-f2'], undefined, 'Research', 'list')
  for (const n of range(21, 30)) add(`u-t${n}`, 'u-f1', [], page(n))
  add('u-f2', 'u-f1', [...range(31, 40).map(n => `u-t${n}`), 'u-f3'], undefined, 'Papers', 'list')
  for (const n of range(31, 40)) add(`u-t${n}`, 'u-f2', [], page(n))
  add('u-f3', 'u-f2', range(41, 49).map(n => `u-t${n}`), undefined, 'Old', 'list')
  for (const n of range(41, 49)) add(`u-t${n}`, 'u-f3', [], page(n))
  add('u-split', 'u-pinned', ['u-t50', 'u-t51'], undefined, undefined, 'splitView')
  for (const n of [50, 51]) add(`u-t${n}`, 'u-split', [], page(n))
  add('u-f4', 'u-pinned', range(52, 59).map(n => `u-t${n}`), undefined, 'Tools', 'list')
  for (const n of range(52, 59)) add(`u-t${n}`, 'u-f4', [], page(n))
  add('u-pinned', null, [...loose, 'u-f1', 'u-split', 'u-f4'])
  add('u-unpinned', null)
  add('h-fav', null, ['h-fav-1']); add('h-fav-1', 'h-fav', [], `https://${tag}-home.test/fav`)
  add('h-pinned', null, ['h-t1']); add('h-t1', 'h-pinned', [], `https://${tag}-home.test/kept`)
  add('h-unpinned', null)
  add('n-pinned', null, ['n-t1']); add('n-t1', 'n-pinned', [], `https://${tag}-notes.test/kept`)
  add('n-unpinned', null)
  const space = (id: string, title: string, owner: string, prefix: string): Json => ({ id: `${tag}-${id}`, title,
    profile: profile(owner), containerIDs: ['pinned', `${prefix}-pinned`, 'unpinned', `${prefix}-unpinned`] })
  const spaces = universeProfile === 'Default'
    ? [space('universe', 'UNIVERSE', 'Default', 'u'), space('home', 'Home', 'Default', 'h'), space('notes', 'Notes', 'Default', 'n')]
    : [space('home', 'Home', 'Default', 'h'), space('universe', 'UNIVERSE', universeProfile, 'u'), space('notes', 'Notes', 'Default', 'n')]
  return { version: 1, sidebar: { containers: [{ global: {} }, {
    items: items.flatMap(item => [item.id, item]), spaces: spaces.flatMap(space => [space.id, space]),
    topAppsContainerIDs: universeProfile === 'Default' ? [profile('Default'), 'u-fav'] : [profile('Default'), 'h-fav', profile(universeProfile), 'u-fav'],
  }] } }
}

export function makeYabArc(root: string, owner = 'Profile 1'): string {
  json(root, 'Arc/StorableSidebar.json', yabArcSidebar(owner))
  for (const name of ['Default', 'Profile 1']) json(root, `Arc/User Data/${name}/Preferences`, { profile: { name } })
  return join(root, 'Arc/User Data', owner)
}

/** Same on-disk Chromium schema, intentionally not a channel/version matrix. */
export function makeYabChromium(root: string, browser: 'Chrome' | 'Brave'): string {
  const base = `${browser}/Default`
  const site = (id: string, name: string, url: string): Json => ({ type: 'url', id, name, url })
  const folder = (name: string, children: Json[]): Json => ({ type: 'folder', name, children })
  json(root, `${browser}/Local State`, { profile: { info_cache: { Default: { name: 'Personal' }, 'Profile 2': { name: 'Work' } } } })
  json(root, `${base}/Bookmarks`, { roots: {
    bookmark_bar: folder('Toolbar', [site('1', 'Mail', 'https://mail.test/'), folder('Work', [site('2', 'Docs', 'https://docs.test/'), site('3', 'Desk', 'https://desk.test/')])]),
    other: folder('Other', []), synced: folder('Mobile', [site('4', 'Phone', 'https://phone.test/')]),
  } })
  json(root, `${base}/AccountBookmarks`, { roots: {
    bookmark_bar: folder('Toolbar', [site('1', 'Mail', 'https://mail.test/'), folder('Work', [site('2', 'Docs', 'https://docs.test/'), site('5', 'Plan', 'https://plan.test/')])]),
    other: folder('Other', [site('6', 'Read', 'https://read.test/')]),
  } })
  json(root, `${browser}/Profile 2/AccountBookmarks`, { roots: { bookmark_bar: folder('Toolbar', [site('1', 'Solo', 'https://solo.test/')]) } })
  return join(root, base)
}

export function makeYabFirefox(root: string): string {
  writeFixture(root, 'Firefox/profiles.ini', '[Profile1]\nName=old\nIsRelative=1\nPath=Profiles/old.default\n[Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/main.default-release\nDefault=1\n[InstallFixture]\nDefault=Profiles/main.default-release\nLocked=1\n')
  const path = fixturePath(root, 'Firefox/Profiles/main.default-release/places.sqlite')
  mkdirSync(dirname(path), { recursive: true })
  execFileSync('sqlite3', [path], { input: `
    CREATE TABLE moz_places(id INTEGER PRIMARY KEY,url TEXT,title TEXT,visit_count INTEGER,hidden INTEGER,typed INTEGER,last_visit_date INTEGER,guid TEXT);
    CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY,type INTEGER,fk INTEGER,parent INTEGER,position INTEGER,title TEXT,dateAdded INTEGER,guid TEXT);
    CREATE TABLE moz_historyvisits(id INTEGER PRIMARY KEY,place_id INTEGER,visit_date INTEGER,visit_type INTEGER,from_visit INTEGER);
    INSERT INTO moz_bookmarks VALUES (1,2,NULL,0,0,'',0,'root________'),(2,2,NULL,1,0,'menu',0,'menu________'),(3,2,NULL,1,1,'toolbar',0,'toolbar_____'),(4,2,NULL,1,2,'tags',0,'tags________'),(5,2,NULL,1,3,'unfiled',0,'unfiled_____'),(6,2,NULL,1,4,'mobile',0,'mobile______');
    INSERT INTO moz_places VALUES (10,'https://docs.test/','Docs',2,0,1,1700000000001000,'p-docs'),(11,'https://news.test/','News',1,0,0,1700000000002000,'p-news'),(12,'place:tag=work','Query',0,0,0,NULL,'p-query');
    INSERT INTO moz_bookmarks VALUES (20,2,NULL,3,0,'Work',1700000000000000,'f-work'),(21,1,10,20,0,'Docs',1700000000000000,'b-docs'),(22,3,NULL,3,1,'',0,'separator'),(23,1,11,3,2,'News',0,'b-news'),(24,1,12,2,0,'Query',0,'b-query');
    INSERT INTO moz_historyvisits VALUES (1,10,1700000000000000,1,0),(2,10,1700000000001000,2,1),(3,11,1700000000002000,1,0);
  `, timeout: 10_000, stdio: ['pipe', 'pipe', 'pipe'] })
  return dirname(path)
}

/** Stored ZIP writer independent of Radius's reader and CRC implementation. */
export function makeYabSafari(root: string, invalid = false): string {
  const entries: Array<[string, string]> = invalid ? [['notes.txt', 'hello'], ['photo.json', '{}']] : [
    ['Zahlungskarten.json', JSON.stringify({ metadata: { data_type: 'payment_cards' }, payment_cards: [{ card_number: '4242424242424242', cardholder_name: 'Fixture', card_expiration_month: 11, card_expiration_year: 2027 }] })],
    ['Passwörter.csv', 'Title,URL,Username,Password,Notes,OTPAuth\nexample.com,https://example.com/,fixture,synthetic-only,,\n'],
    ['Lesezeichen.html', '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://apple.test/">Apple</A></DL>'],
    ['Verlauf.json', JSON.stringify({ metadata: { data_type: 'history' }, history: [{ url: 'https://apple.test/', time_usec: 1722367302951213, visits_count: 1 }] })],
    ['Erweiterungen.json', JSON.stringify({ metadata: { data_type: 'extensions' }, extensions: [] })],
  ]
  const crc = (data: Buffer): number => {
    let value = 0xffffffff
    for (const byte of data) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0) }
    return (value ^ 0xffffffff) >>> 0
  }
  const locals: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const [filename, text] of entries) {
    const name = Buffer.from(`Safari Export/${filename}`), data = Buffer.from(text), checksum = crc(data)
    const local = Buffer.alloc(30), header = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6)
    local.writeUInt32LE(checksum, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26)
    header.writeUInt32LE(0x02014b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(20, 6); header.writeUInt16LE(0x800, 8)
    header.writeUInt32LE(checksum, 16); header.writeUInt32LE(data.length, 20); header.writeUInt32LE(data.length, 24); header.writeUInt16LE(name.length, 28); header.writeUInt32LE(offset, 42)
    locals.push(local, name, data); central.push(header, name); offset += local.length + name.length + data.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return writeFixture(root, invalid ? 'not-safari.zip' : 'Safari Export.zip', Buffer.concat([...locals, directory, end]))
}

export function makeYabDia(root: string): string {
  const data = 'Dia/User Data'
  json(root, `${data}/Local State`, { profile: { info_cache: { Default: { name: 'Personal' }, 'Profile 1': { name: 'Work' } } } })
  for (const owner of ['Default', 'Profile 1']) json(root, `${data}/${owner}/Preferences`, {})
  json(root, 'Dia/StorableProfileContainers.json', { version: 1, containers: ['Default', 'Profile 1'].map(owner => ({
    id: { profileID: owner, container: { window: { _0: `W-${owner}` } } },
    tabs: [{ contents: [{ variant: { webContent: { _0: { url: owner === 'Default' ? 'https://home.test/' : 'https://work.test/', title: owner } } } }] }],
  })) })
  return join(root, data)
}
