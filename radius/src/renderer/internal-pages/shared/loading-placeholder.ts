/** Shared by the small boot entries and React, without importing the app graph. */
export type InternalPageLoadingKind = 'chat' | 'file'

const line = (width: number): string =>
  `<div class="h-3 rounded bg-neutral-200/80 dark:bg-neutral-800/75" style="width:${width}%"></div>`

export function internalPageLoadingMarkup(kind: InternalPageLoadingKind): string {
  const body = kind === 'chat'
    ? `<div class="ml-auto mb-8 w-3/5 space-y-3 rounded-2xl bg-neutral-100 p-4 dark:bg-neutral-900">${line(90)}${line(60)}</div>`
      + `<div class="space-y-3">${[92, 100, 84, 96, 58].map(line).join('')}</div>`
      + `<div class="mt-8 space-y-3">${[85, 96, 65].map(line).join('')}</div>`
    : `<div class="space-y-4">${[48, 72, 63, 84, 55, 76, 68, 42, 78, 60, 86, 54].map(line).join('')}</div>`
  return `<div data-radius-page-loading="${kind}" role="status" aria-label="${kind === 'chat' ? 'Loading conversation' : 'Loading file'}" class="h-full overflow-hidden px-6 pt-8 ${kind === 'chat' ? 'pb-[calc(var(--chat-transcript-bottom-inset,96px)+24px)]' : 'pb-6'}">`
    + `<div aria-hidden="true" class="mx-auto w-full ${kind === 'chat' ? 'max-w-3xl' : ''}">${body}</div></div>`
}
