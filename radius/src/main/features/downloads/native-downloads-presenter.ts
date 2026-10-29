export type NativeDownloadsPresenter = 'preview' | 'swift'

/** Use the dev preview's native renderer by default, so its styling is shared. */
export function presentNativeDownloadsPopover(options: {
  preview?: () => boolean
  swift?: () => boolean
  preferSwift?: boolean
}): NativeDownloadsPresenter | null {
  const order: NativeDownloadsPresenter[] = options.preferSwift
    ? ['swift', 'preview']
    : ['preview', 'swift']
  for (const presenter of order) {
    if (options[presenter]?.()) return presenter
  }
  return null
}
