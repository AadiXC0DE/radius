import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { buildRadiusCoreSurfaceUrl } from '@shared/radius-core-surfaces'

export type DevFileViewerLabFixtures = {
  rootPath: string
  filePath: string
  missingPath: string
  url: string
}

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

function minimalPdf(): Buffer {
  const contentStream = 'BT /F1 18 Tf 36 92 Td (Radius File Viewer PDF Fixture) Tj ET\n'
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 160] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream)} >>\nstream\n${contentStream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body))
    body += object
  }
  const xrefOffset = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n`
  body += '0000000000 65535 f \n'
  for (const offset of offsets.slice(1)) {
    body += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(body)
}

function writeFixture(path: string, contents: string | NodeJS.ArrayBufferView): void {
  writeFileSync(path, contents)
}

export function prepareDevFileViewerLabFixtures(userDataPath: string): DevFileViewerLabFixtures {
  const rootPath = join(userDataPath, 'dev-file-viewer-lab')
  const sourceDirectory = join(rootPath, 'src')
  const notesDirectory = join(rootPath, 'notes')
  const mediaDirectory = join(rootPath, 'media')
  const dataDirectory = join(rootPath, 'data')
  for (const directory of [rootPath, sourceDirectory, notesDirectory, mediaDirectory, dataDirectory]) {
    mkdirSync(directory, { recursive: true })
  }

  writeFixture(join(rootPath, 'README.md'), [
    '# Radius File Viewer Lab',
    '',
    'Use the sidebar to move between fixtures and verify Back/Forward navigation.',
    '',
    '- Text rendering',
    '- Workspace-tree selection',
    '- URL and line routing',
    '- Media and error states',
    '',
  ].join('\n'))
  writeFixture(join(sourceDirectory, 'example.ts'), [
    'export type FileViewerFixture = {',
    "  name: string",
    "  purpose: 'navigation' | 'preview'",
    '}',
    '',
    'export const fixture: FileViewerFixture = {',
    "  name: 'File Viewer Lab',",
    "  purpose: 'navigation',",
    '}',
    '',
  ].join('\n'))
  writeFixture(join(notesDirectory, 'file with spaces.md'), [
    '# Spaces and URL encoding',
    '',
    'This file verifies that paths containing spaces survive every URL representation.',
    '',
  ].join('\n'))
  writeFixture(join(mediaDirectory, 'pixel.png'), ONE_PIXEL_PNG)
  writeFixture(join(mediaDirectory, 'vector.svg'), [
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">',
    '  <rect width="480" height="240" rx="24" fill="#171717"/>',
    '  <circle cx="96" cy="120" r="48" fill="#60a5fa"/>',
    '  <text x="168" y="132" fill="#ffffff" font-family="system-ui" font-size="28">Radius file viewer</text>',
    '</svg>',
  ].join('\n'))
  writeFixture(join(mediaDirectory, 'sample.pdf'), minimalPdf())
  writeFixture(join(mediaDirectory, 'broken-video.mp4'), Buffer.from('not a valid mp4 file'))
  writeFixture(join(dataDirectory, 'sample.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 128, 64]))

  const largePath = join(dataDirectory, 'large.txt')
  const expectedLargeSize = 1024 * 1024 + 4096
  let shouldWriteLargeFile = true
  try {
    shouldWriteLargeFile = statSync(largePath).size !== expectedLargeSize
  } catch {
    shouldWriteLargeFile = true
  }
  if (shouldWriteLargeFile) {
    writeFixture(largePath, Buffer.alloc(expectedLargeSize, 'L'))
  }

  const missingPath = join(rootPath, 'missing-file.ts')
  rmSync(missingPath, { force: true })
  const filePath = join(rootPath, 'README.md')
  const url = buildRadiusCoreSurfaceUrl('file-viewer-lab', {
    query: {
      workspacePath: rootPath,
      filePath,
      missingPath,
    },
  })
  if (!url) throw new Error('File Viewer Lab surface is unavailable')

  return { rootPath, filePath, missingPath, url }
}
