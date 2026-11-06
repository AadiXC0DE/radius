import { internalPageLoadingMarkup, type InternalPageLoadingKind } from './loading-placeholder'

export function InternalPageLoading({ kind }: { kind: InternalPageLoadingKind }) {
  // Before content is available, the shared boot/React loading state contains
  // no page or user data. Chat geometry belongs to the transcript renderer.
  return <div className="h-full" dangerouslySetInnerHTML={{ __html: internalPageLoadingMarkup(kind) }} />
}
