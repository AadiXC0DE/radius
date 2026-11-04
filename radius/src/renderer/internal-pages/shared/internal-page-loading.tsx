import { internalPageLoadingMarkup, type InternalPageLoadingKind } from './loading-placeholder'

export function InternalPageLoading({ kind }: { kind: InternalPageLoadingKind }) {
  // The markup contains only fixed skeleton geometry, never page or user data.
  return <div className="h-full" dangerouslySetInnerHTML={{ __html: internalPageLoadingMarkup(kind) }} />
}
