import * as React from 'react';
export function InlineToolStatusView({ active, activeLabel, completedLabel, shimmerStyle, }) {
    return (<div className="group flex min-w-0 items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300">
      {active ? (<span style={shimmerStyle} className="flex min-w-0 items-center gap-1">
          {activeLabel}
        </span>) : (<>{completedLabel}</>)}
    </div>);
}
