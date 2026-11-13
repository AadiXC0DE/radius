import assert from 'node:assert/strict'
import { app, BrowserWindow, nativeImage, session } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createCipheriv, createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { ImportContext } from '../../../src/main/features/settings/import-data/context'
import { SettingsImportFlow, type ImportJob } from '../../../src/main/features/settings/import-data/flow'
import { importSpaceProfileSession, writeImportedSpaces } from '../../../src/main/features/settings/import-data/space-writer'
import { getSpaceRegistry } from '../../../src/main/features/profiles/registry/space-store'
import { SpaceSessionRouter } from '../../../src/main/features/profiles/window-manager/space-session-router'
import { readTabSessionProfile, writeTabSessionProfileSnapshot } from '../../../src/main/features/tabs/tab-session-store'
import { fixtureProfile, failures } from './import-spaces-registry'

const directory = process.env.RADIUS_IMPORT_SESSION_FIXTURE_DATA!
app.setPath('userData', join(directory, 'destination'))
app.on('window-all-closed', () => {})

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  let firstCookie: string | undefined
  const server = createServer((request, response) => {
    firstCookie ??= request.headers.cookie ?? ''
    response.end('<title>Imported signed-in page</title>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address === 'object')
  const signedInUrl = `http://127.0.0.1:${address.port}/pin`
  mkdirSync(fixtureProfile.importedFrom, { recursive: true })
  const sourceKey = pbkdf2Sync('fixture-only-secret', 'saltysalt', 1003, 16, 'sha1')
  const cipher = createCipheriv('aes-128-cbc', sourceKey, Buffer.alloc(16, 32))
  const cookie = Buffer.concat([Buffer.from('v10'), cipher.update(Buffer.concat([
    createHash('sha256').update('127.0.0.1').digest(), Buffer.from('fixture-session'),
  ])), cipher.final()])
  const favicon = nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 255), { width: 16, height: 16 }).toPNG().toString('base64')
  execFileSync('/usr/bin/python3', ['-c', `
import sqlite3,json,sys,os,base64
p=json.load(sys.stdin)
d=sqlite3.connect(os.path.join(p['path'],'Cookies'))
d.executescript('CREATE TABLE meta(key TEXT,value INTEGER); INSERT INTO meta VALUES ("version",24); CREATE TABLE cookies(host_key TEXT,name TEXT,path TEXT,value TEXT,encrypted_value BLOB,expires_utc INTEGER,is_secure INTEGER,is_httponly INTEGER,samesite INTEGER,has_expires INTEGER);')
d.execute('INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?)',('127.0.0.1','fixture_auth','/','',bytes.fromhex(p['cookie']),0,0,1,1,0))
d.commit();d.close()
d=sqlite3.connect(os.path.join(p['path'],'Favicons'))
d.executescript('CREATE TABLE icon_mapping(page_url TEXT,icon_id INTEGER); CREATE TABLE favicons(id INTEGER,url TEXT); CREATE TABLE favicon_bitmaps(icon_id INTEGER,image_data BLOB,width INTEGER);')
d.execute('INSERT INTO favicons VALUES (1,?)',(p['url']+'/favicon.ico',))
d.execute('INSERT INTO icon_mapping VALUES (?,1)',(p['url'],))
d.execute('INSERT INTO icon_mapping VALUES (?,1)',('https://fixture.invalid/open',))
d.execute('INSERT INTO favicon_bitmaps VALUES (1,?,16)',(base64.b64decode(p['favicon']),))
d.commit();d.close()
`], { input: JSON.stringify({ path: fixtureProfile.importedFrom, cookie: cookie.toString('hex'), url: signedInUrl, favicon }) })
  const identifier = Buffer.from('profile/Default/tabs')
  const salt = createHmac('sha256', Buffer.from('iOe1Ue/XtonbieE/5m1nAgewvWQlePHRcKnoU10EyOM=', 'base64')).update(identifier).digest()
  const prk = createHmac('sha256', salt).update(sourceKey).digest()
  const key = createHmac('sha256', prk).update(Buffer.concat([identifier, Buffer.from([1])])).digest()
  // All source rows are synthetic. The production reader opens this SQLCipher DB.
  const sql = `
    CREATE TABLE nodes(id INTEGER, kind TEXT, entity_id TEXT, parent_id INTEGER, "order" INTEGER, space_id TEXT, deleted_at TEXT);
    CREATE TABLE tabs(id TEXT, node_id INTEGER, split_view_widths TEXT);
    CREATE TABLE tab_groups(id TEXT, node_id INTEGER, title TEXT, theme TEXT, icon TEXT, creation_date TEXT);
    CREATE TABLE content_panes(id TEXT, node_id INTEGER, custom_title TEXT, tab_session_id INTEGER, last_active_date TEXT);
    CREATE TABLE web_contents(id INTEGER, content_pane_id TEXT, url TEXT, title TEXT);
    CREATE TABLE spaces(id TEXT, title TEXT, theme TEXT, theme_intensity REAL, creation_date TEXT);
    INSERT INTO spaces VALUES ('pink','Research','pink',NULL,'2026-01-01'),('green','Reading','green',NULL,'2026-01-02');
    INSERT INTO nodes VALUES (1,'pinned_container','pins',NULL,0,'pink',NULL),
      (2,'tab','pin',1,0,'pink',NULL),(3,'content_pane','p3',2,0,NULL,NULL),
      (4,'window','window',NULL,1,'pink',NULL),(5,'tab','open',4,0,'pink',NULL),(6,'content_pane','p6',5,0,NULL,NULL),
      (7,'group','group',4,1,'pink',NULL),(8,'tab','split',7,0,'pink',NULL),
      (9,'content_pane','p9',8,0,NULL,NULL),(10,'content_pane','p10',8,1,NULL,NULL),
      (11,'window','reading-window',NULL,2,'green',NULL),(12,'tab','reading',11,0,'green',NULL),(13,'content_pane','p13',12,0,NULL,NULL);
    INSERT INTO tabs VALUES ('pin',2,NULL),('open',5,NULL),('split',8,'[0.6,0.4]'),('reading',12,NULL);
    INSERT INTO tab_groups VALUES ('group',7,'Source group','pink',NULL,'2026-01-01');
    INSERT INTO content_panes VALUES ('p3',3,NULL,3,'2026-01-01'),('p6',6,NULL,6,'2026-01-01'),('p9',9,NULL,9,'2026-01-01'),('p10',10,NULL,10,'2026-01-01'),('p13',13,NULL,13,'2026-01-01');
    INSERT INTO web_contents VALUES (3,'p3','${signedInUrl}','Pin'),(6,'p6','https://fixture.invalid/open','Open'),
      (9,'p9','https://fixture.invalid/left','Left'),(10,'p10','https://fixture.invalid/right','Right'),(13,'p13','https://fixture.invalid/reading','Reading');
  `
  execFileSync('/usr/bin/python3', ['-c', `
import ctypes,json,sys
p=json.load(sys.stdin)
l=ctypes.CDLL('/Applications/Dia.app/Contents/Frameworks/GRDB.framework/Versions/A/GRDB')
l.sqlite3_open.argtypes=[ctypes.c_char_p,ctypes.POINTER(ctypes.c_void_p)]
l.sqlite3_key.argtypes=[ctypes.c_void_p,ctypes.c_void_p,ctypes.c_int]
l.sqlite3_exec.argtypes=[ctypes.c_void_p,ctypes.c_char_p,ctypes.c_void_p,ctypes.c_void_p,ctypes.POINTER(ctypes.c_char_p)]
l.sqlite3_close.argtypes=[ctypes.c_void_p]
d=ctypes.c_void_p()
assert l.sqlite3_open(p['path'].encode(),ctypes.byref(d))==0
k=("x'%s'"%p['key']).encode()
assert l.sqlite3_key(d,k,len(k))==0
e=ctypes.c_char_p()
assert l.sqlite3_exec(d,p['sql'].encode(),None,None,ctypes.byref(e))==0,e.value
l.sqlite3_close(d)
`], { input: JSON.stringify({ path: join(fixtureProfile.importedFrom, 'tabs.db'), key: key.toString('hex'), sql }) })
  sourceKey.fill(0); key.fill(0); prk.fill(0)
  const context = new ImportContext(async () => Buffer.from('fixture-only-secret'))
  const registry = getSpaceRegistry()
  const originalSpace = registry.list()[0]
  const oldWindow = { id: registry.newWindowSessionId(originalSpace.id), updatedAt: 1,
    tabs: [{ id: 'existing', url: 'https://fixture.invalid/existing' }], groups: [], activeTabId: 'existing' }
  assert(writeTabSessionProfileSnapshot(fixtureProfile.id, { version: 3, windows: [oldWindow], lastActiveWindowId: oldWindow.id }))
  const previous = readTabSessionProfile(fixtureProfile.id, true)!
  const router = new SpaceSessionRouter({ load: () => null, save() {}, spaces: () => registry.list(),
    spaceForSession: (profile, id) => registry.spaceForSession(profile, id), readProfile: readTabSessionProfile,
    newSessionId: id => registry.newWindowSessionId(id), report() {} })
  const root = { profileId: fixtureProfile.id, spaceId: originalSpace.id, sessionId: oldWindow.id }
  router.remember(root, { durable: true })
  const includeOpenTabs = new SettingsImportFlow({} as never).includeOpenTabs
  assert.equal(includeOpenTabs, true)
  const jobFor = (space: string): ImportJob => ({ id: space, kind: 'tabs', destination: '', includeOpenTabs,
    candidate: { id: space, name: 'Fixture profile', source: 'dia', profilePath: fixtureProfile.importedFrom, color: '#0000FF',
      data: { profileName: 'Fixture profile', userDataPath: join(directory, 'source'), workspaceId: space } } })
  const pinkJob = jobFor('pink')
  const signIns = await importSpaceProfileSession(pinkJob, context)
  assert.equal(signIns.count, 1)
  assert.deepEqual(signIns.warnings, [])
  assert.equal((await session.fromPartition(fixtureProfile.partition).cookies.get({ url: signedInUrl }))[0]?.value, 'fixture-session')
  assert.equal((await session.fromPartition('persist:unrelated-profile').cookies.get({ url: signedInUrl })).length, 0)
  const imported = await writeImportedSpaces(pinkJob, context)
  assert.equal(imported.count, 4, 'Default import includes the ordinary open tab')
  const pink = registry.list().find(space => space.importOrigin?.spaceId === 'pink')!
  assert.equal(pink.look?.colors[0].hex, '#E89BC0', 'Dia space theme overrides Chromium profile color')
  assert.equal(registry.get(originalSpace.id)?.name, originalSpace.name)
  const selection = router.select(root, pink)
  assert(selection.saved, 'The running browser must select the imported seed')
  assert.equal(selection.saved.tabs[0].favicons?.[0], `data:image/png;base64,${favicon}`, 'Stored seed must include source favicon')
  const host = new BrowserWindow({ show: false, profilePersistentTabs: false,
    browserTabSessionWindow: selection.saved,
    browserTabSessionOptions: { partition: fixtureProfile.partition, maxTabs: 4 },
    webPreferences: { partition: fixtureProfile.partition, contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false },
  })
  await host.loadURL('data:text/html,<title>Space import verification</title>')
  assert.equal(host.isVisible(), false)
  assert.equal(host.getBrowserTabs().length, 4)
  assert.equal(host.getBrowserTabs().filter(tab => tab.pinned).length, 1)
  assert.equal(host.getBrowserTabGroups().length, 1)
  assert.deepEqual(host.getBrowserTabs().map(tab => tab.url), selection.saved.tabs.map(tab => tab.url))
  const restoredIcon = await host.webContents.executeJavaScript(`(async () => {
    const snapshot = window.webContents.getCurrentWindowSnapshot();
    return { materialized: snapshot.states[1].materialized, image: await snapshot.handles[1].getFaviconImageForPageUrl('https://fixture.invalid/open',16) };
  })()`)
  assert.equal(restoredIcon.materialized, false, 'Icon lookup must work for an unloaded tab')
  assert(restoredIcon.image.pngData?.length > 0, 'The native favicon cache must return pixels for the imported page')
  assert.equal(restoredIcon.image.pixelWidth, 16)
  assert.equal(restoredIcon.image.error, null)
  await host.webContents.executeJavaScript('window.webContents.activateTab(window.webContents.getCurrentWindowSnapshot().ids[0]); undefined')
  const deadline = Date.now() + 5000
  while (firstCookie === undefined && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
  assert(firstCookie?.includes('fixture_auth=fixture-session'), 'The restored page’s first request must carry the imported sign-in cookie')
  const layout = await host.webContents.executeJavaScript('window.webContents.getCurrentWindowSnapshot().layout')
  assert.equal(layout.slots.at(-1).root.kind, 'split')
  const pinkBefore = readTabSessionProfile(fixtureProfile.id, true)!.windows.find(window => window.id === selection.saved!.id)
  await writeImportedSpaces(jobFor('green'), context)
  const after = readTabSessionProfile(fixtureProfile.id, true)!
  assert.deepEqual(after.windows.find(window => window.id === oldWindow.id), previous.windows[0])
  assert.deepEqual(after.windows.find(window => window.id === selection.saved!.id), pinkBefore)
  assert.equal(after.lastActiveWindowId, oldWindow.id)
  const green = registry.list().find(space => space.importOrigin?.spaceId === 'green')!
  assert.equal(green.look?.colors[0].hex, '#7BD3A0')
  assert.equal(router.select(root, green).saved?.tabs.length, 1)
  assert.equal(failures.length, 0)
  await context.dispose()
  host.destroy()
  await new Promise<void>(resolve => server.close(() => resolve()))
  console.log('Space import checks passed: encrypted Dia source, first-request sign-in cookie, profile isolation, cached favicons, theme colors, open tabs, pins, group, split, live routing and preservation of existing spaces')
}).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
