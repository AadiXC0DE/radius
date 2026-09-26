import type { ChatAttachmentKind } from '@inspector/contracts'

const EXTENSION_KIND_ENTRIES: ReadonlyArray<[RegExp, ChatAttachmentKind]> = [
  [/\.(apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i, 'image'],
  [/\.(m4v|mkv|mov|mp4|mpeg|mpg|webm)$/i, 'video'],
  [/\.pdf$/i, 'pdf'],
  [/\.(txt|md|markdown|rtf)$/i, 'text'],
  [/\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|swift|c|cc|cpp|cxx|h|hpp|hh|cs|php|rb|sql|html|css|scss|sass|less|json|ya?ml|toml|xml|ini|env|sh|bash|zsh|fish|ps1|bat|dockerfile|gitignore|gitattributes)$/i, 'code'],
  [/\.(log|trace|crash|stacktrace)$/i, 'log'],
  [/\.(csv|tsv|jsonl|ndjson)$/i, 'data'],
  [/\.(docx|pptx|doc|ppt)$/i, 'document'],
  [/\.(xlsx|xlsm|xls)$/i, 'spreadsheet'],
  [/\.stl$/i, 'model'],
  [/\.(zip|tar|tgz|gz|bz2|xz|7z|rar)$/i, 'archive'],
]

export const ACCEPTED_BROWSER_SHELL_ATTACHMENT_TYPES = [
  'image/apng',
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/svg+xml',
  'image/webp',
  'video/*',
  'video/mp4',
  'video/mpeg',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/x-matroska',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/rtf',
  'text/csv',
  'text/tab-separated-values',
  'application/json',
  'application/x-ndjson',
  'application/x-rtf',
  'application/rtf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'model/stl',
  '.apng',
  '.avif',
  '.bmp',
  '.gif',
  '.ico',
  '.jpeg',
  '.jpg',
  '.png',
  '.svg',
  '.webp',
  '.m4v',
  '.mkv',
  '.mov',
  '.mp4',
  '.mpeg',
  '.mpg',
  '.webm',
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.rtf',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.swift',
  '.c',
  '.cc',
  '.cpp',
  '.cxx',
  '.h',
  '.hpp',
  '.hh',
  '.cs',
  '.php',
  '.rb',
  '.sql',
  '.html',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.ini',
  '.env',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.bat',
  '.dockerfile',
  '.gitignore',
  '.gitattributes',
  '.log',
  '.trace',
  '.crash',
  '.stacktrace',
  '.csv',
  '.tsv',
  '.jsonl',
  '.ndjson',
  '.docx',
  '.pptx',
  '.doc',
  '.ppt',
  '.xlsx',
  '.xlsm',
  '.xls',
  '.stl',
].join(',')

function extensionKind(fileName: string): ChatAttachmentKind | null {
  for (const [pattern, kind] of EXTENSION_KIND_ENTRIES) {
    if (pattern.test(fileName)) return kind
  }
  return null
}

export function classifyChatAttachmentKind(input: {
  originalName?: string | null
  mimeType?: string | null
  attachmentKind?: ChatAttachmentKind | null
}): ChatAttachmentKind {
  if (input.attachmentKind && input.attachmentKind !== 'unknown') return input.attachmentKind

  const mimeType = (input.mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  const kindByExtension = extensionKind(input.originalName ?? '')
  // STL can contain binary geometry even when the OS reports a text MIME type.
  if (kindByExtension === 'model' || mimeType === 'model/stl') return 'model'
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType === 'application/pdf') return 'pdf'
  if (mimeType.startsWith('text/')) {
    if (mimeType === 'text/csv' || mimeType === 'text/tab-separated-values') return 'data'
    return 'text'
  }
  if (
    mimeType === 'application/json' ||
    mimeType === 'application/x-ndjson' ||
    mimeType === 'application/jsonl'
  ) {
    return 'data'
  }
  if (
    mimeType === 'application/msword' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.ms-powerpoint' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    return 'document'
  }
  if (
    mimeType === 'application/vnd.ms-excel' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return 'spreadsheet'
  }
  if (
    mimeType === 'application/zip' ||
    mimeType === 'application/x-tar' ||
    mimeType === 'application/gzip' ||
    mimeType === 'application/x-7z-compressed' ||
    mimeType === 'application/vnd.rar'
  ) {
    return 'archive'
  }

  return kindByExtension ?? 'unknown'
}

export function isSupportedBrowserShellAttachment(input: {
  originalName?: string | null
  mimeType?: string | null
  attachmentKind?: ChatAttachmentKind | null
}): boolean {
  const kind = classifyChatAttachmentKind(input)
  return kind !== 'unknown' && kind !== 'archive'
}

export function isImageAttachmentKind(kind?: ChatAttachmentKind | null, mimeType?: string | null): boolean {
  return kind === 'image' || mimeType?.startsWith('image/') === true
}

export function isVideoAttachmentKind(kind?: ChatAttachmentKind | null, mimeType?: string | null): boolean {
  return kind === 'video' || mimeType?.startsWith('video/') === true
}

export function describeAttachmentKind(kind: ChatAttachmentKind | undefined): string {
  switch (kind) {
    case 'image':
      return 'Image attachment'
    case 'video':
      return 'Video attachment'
    case 'pdf':
      return 'PDF attachment'
    case 'text':
      return 'Text attachment'
    case 'code':
      return 'Code attachment'
    case 'log':
      return 'Log attachment'
    case 'document':
      return 'Document attachment'
    case 'spreadsheet':
      return 'Spreadsheet attachment'
    case 'model':
      return '3D model attachment'
    case 'data':
      return 'Data attachment'
    case 'archive':
      return 'Archive attachment'
    default:
      return 'File attachment'
  }
}
