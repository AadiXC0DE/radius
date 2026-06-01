/**
 * Attachment bucket enum for the LLM payload — port of Dia's
 * `AttachmentContentLLM` bucket structure (section 12 of the doc).
 *
 * The split between `query*` (user-typed attachments), `skill*` (attached
 * by a custom skill), and `all*` (everything available) lets the model
 * see *what's accessible* vs *what's been explicitly attached*.
 */

export type AttachmentBucketKind =
  | 'query'
  | 'skill'
  | 'all'
  | 'suggested'
  | 'auto'

export type AttachmentResourceKind =
  | 'tab'
  | 'file'
  | 'tool'
  | 'format'
  | 'app'

export interface AttachmentBucket {
  kind: AttachmentBucketKind
  resource: AttachmentResourceKind
}

/**
 * Stable string id for a bucket. Used as a JSON object key in the
 * prompt payload so the model sees `queryTabAttachments`,
 * `skillFileAttachments`, etc. — verbatim Dia naming.
 */
export function bucketKey(bucket: AttachmentBucket): string {
  const noun =
    bucket.resource === 'tab' ? 'Tab' :
    bucket.resource === 'file' ? 'File' :
    bucket.resource === 'tool' ? 'Tool' :
    bucket.resource === 'format' ? 'Format' :
    'App'
  const prefix =
    bucket.kind === 'query' ? 'query' :
    bucket.kind === 'skill' ? 'skill' :
    bucket.kind === 'all' ? 'all' :
    bucket.kind === 'suggested' ? 'suggested' :
    'autoAttached'
  return `${prefix}${noun}Attachments`
}

/**
 * Counts companion key (e.g. `queryTabs`, `allFiles`). Dia emits both a
 * scalar count AND the list so the model can short-circuit on count alone.
 */
export function bucketCountKey(bucket: AttachmentBucket): string {
  const noun =
    bucket.resource === 'tab' ? 'Tabs' :
    bucket.resource === 'file' ? 'Files' :
    bucket.resource === 'tool' ? 'Tools' :
    bucket.resource === 'format' ? 'Formats' :
    'Apps'
  const prefix =
    bucket.kind === 'query' ? 'query' :
    bucket.kind === 'skill' ? 'skill' :
    bucket.kind === 'all' ? 'all' :
    bucket.kind === 'suggested' ? 'suggested' :
    'autoAttached'
  return `${prefix}${noun}`
}

export const BUCKET_QUERY_TAB: AttachmentBucket = { kind: 'query', resource: 'tab' }
export const BUCKET_SKILL_TAB: AttachmentBucket = { kind: 'skill', resource: 'tab' }
export const BUCKET_ALL_TAB: AttachmentBucket = { kind: 'all', resource: 'tab' }
export const BUCKET_QUERY_FILE: AttachmentBucket = { kind: 'query', resource: 'file' }
export const BUCKET_SKILL_FILE: AttachmentBucket = { kind: 'skill', resource: 'file' }
export const BUCKET_ALL_FILE: AttachmentBucket = { kind: 'all', resource: 'file' }
export const BUCKET_QUERY_TOOL: AttachmentBucket = { kind: 'query', resource: 'tool' }
export const BUCKET_SUGGESTED_TOOL: AttachmentBucket = { kind: 'suggested', resource: 'tool' }
export const BUCKET_AUTO_APP_FOR_TAB: AttachmentBucket = { kind: 'auto', resource: 'app' }
