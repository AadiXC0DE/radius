import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import type { ChatAttachment } from '@inspector/contracts'
import { prepareSteerFileAttachments } from '../../src/main/lib/chat/steer-file-attachments'
import { chatSteerAttachments, chatSteerFileAttachments } from '../../src/shared/chat/steer-attachments'
import { chatSteerBlockReason, nativeSteerImageAttachments } from '../../src/renderer/features/chat/host/chat-steer-policy'

test('duplicate aliases retain file paths and inline image bytes from either copy', () => {
  const image: ChatAttachment = { id: 'image', originalName: 'screen.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,aW1hZ2U=' }
  const file: ChatAttachment = { id: 'file', originalName: 'screen.mov', mimeType: 'video/quicktime', absolutePath: '/tmp/screen.mov' }
  const metadata = [{ ...image, dataUrl: undefined }, { ...file, absolutePath: undefined }]
  for (const body of [
    { attachments: [image, file], imageAttachments: metadata },
    { attachments: metadata, imageAttachments: [image, file] },
  ]) {
    assert.deepEqual(chatSteerAttachments(body), [image, file])
    assert.equal(chatSteerBlockReason(body), null)
    assert.deepEqual(nativeSteerImageAttachments(body), [image])
  }
})

test('mixed attachments retain file bytes, names and text previews while images stay native', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-steer-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const fixtures = [
    ['recording.mov', 'video/quicktime', Buffer.from([0, 1, 2, 255])],
    ['notes.txt', 'text/plain', Buffer.from('read this steered attachment')],
    ['source.ts', 'text/typescript', Buffer.from('export const answer = 42')],
    ['debug.log', 'text/plain', Buffer.from('attachment debug log')],
    ['rows.csv', 'text/csv', Buffer.from('a,b\n1,2')],
    ['document.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.from([80, 75, 0, 1])],
    ['sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.from([80, 75, 2, 3])],
    ['model.stl', 'model/stl', Buffer.from([0, 5, 10])],
    ['archive.zip', 'application/zip', Buffer.from([80, 75, 4, 5])],
    ['empty.txt', 'text/plain', Buffer.alloc(0)],
  ] as const
  const attachments: ChatAttachment[] = []
  for (const [originalName, mimeType, bytes] of fixtures) {
    const absolutePath = join(root, originalName)
    await writeFile(absolutePath, bytes)
    attachments.push({ id: originalName, originalName, mimeType, absolutePath })
  }
  const image: ChatAttachment = { id: 'image', originalName: 'image.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,aW1hZ2U=' }
  const body = { attachments: [image, ...attachments], imageAttachments: [image, ...attachments] }
  assert.equal(chatSteerBlockReason(body), null)
  assert.equal(chatSteerAttachments(body).length, fixtures.length + 1)
  assert.deepEqual(nativeSteerImageAttachments(body), [image])
  assert.deepEqual(chatSteerFileAttachments(body), attachments)
  const prompt = await prepareSteerFileAttachments(chatSteerAttachments(body))
  assert.ok(prompt)
  assert.match(prompt, /read this steered attachment/)
  assert.doesNotMatch(prompt, /image\.png|data:image/)
  for (const [name, , bytes] of fixtures) {
    assert.ok(prompt.includes(join(root, name)), name)
    assert.deepEqual(await readFile(join(root, name)), bytes)
  }
})

test('inline recordings are materialized at a stable path for retries', async (t) => {
  const bytes = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112])
  const attachment: ChatAttachment = {
    id: `steer-recording-${Date.now()}`, originalName: 'screen.mov', mimeType: 'video/quicktime',
    dataUrl: `data:video/quicktime;base64,${bytes.toString('base64')}`,
  }
  const first = await prepareSteerFileAttachments([attachment])
  const second = await prepareSteerFileAttachments([attachment])
  assert.equal(first, second)
  const path = /^- path: (.+)$/m.exec(first!)?.[1]
  assert.ok(path)
  t.after(() => rm(dirname(path), { recursive: true, force: true }))
  assert.deepEqual(await readFile(path), bytes)
})

test('a missing, unmaterializable or directory attachment rejects the entire steer', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-steer-unreadable-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'good.txt'), 'valid attachment')
  const good = { originalName: 'good.txt', absolutePath: join(root, 'good.txt') }
  for (const broken of [
    { originalName: 'missing.mov', absolutePath: join(root, 'missing.mov') },
    { originalName: 'no-data.mov' },
    { originalName: 'folder.zip', absolutePath: root },
    { originalName: 'bad-data.zip', dataUrl: 'not a data URL' },
  ]) {
    await assert.rejects(prepareSteerFileAttachments([good, broken]), /attachment|Attachment/)
  }
})

test('PDF extraction failure still leaves the original readable PDF available', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-steer-pdf-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const filePath = join(root, 'scan.pdf')
  await writeFile(filePath, '%PDF-1.7\nno text layer')
  const prompt = await prepareSteerFileAttachments([{ originalName: 'scan.pdf', mimeType: 'application/pdf', absolutePath: filePath }])
  assert.ok(prompt?.includes(filePath))
})
