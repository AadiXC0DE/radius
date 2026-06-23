import * as React from 'react';
function ThinkingChildRenderer({ item, isActive, toolRenderer, exploreRenderer, }) {
    if (item.kind === 'tool') {
        return <>{toolRenderer(item, isActive, { nestedInSharedHeading: true })}</>;
    }
    if (item.kind === 'explore' && exploreRenderer)
        return <>{exploreRenderer(item, isActive)}</>;
    return null;
}
export function SharedThinkingView({ isActive, children: childItems, renderTool, renderExplore, }) {
    const hasChildren = Boolean(childItems && childItems.length > 0);
    // Once reasoning is no longer active the shimmer is gone — reasoning never
    // persists in the transcript. Nested tool/explore children (if any) are not
    // reasoning prose and keep rendering as their own collapsed headers.
    if (!isActive && !hasChildren)
        return null;
    return (<div data-streaming-style-part="thinking-inline" className="space-y-1 text-sm leading-6 text-(--chat-message-text)">
      {hasChildren && childItems.map((childItem) => (<ThinkingChildRenderer key={childItem.key} item={childItem} isActive={isActive} toolRenderer={renderTool} exploreRenderer={renderExplore}/>))}
      {isActive && (<div className="inline-flex max-w-full items-center gap-1 text-left text-[15px] leading-6 text-neutral-400 dark:text-neutral-500">
          <span data-streaming-style-part="thinking-shimmer" className="shimmer-text min-w-0 select-none truncate font-normal">
            Thinking
          </span>
        </div>)}
    </div>);
}
