import * as React from 'react';
export function SystemNoticeView({ item }) {
    if (item.display === 'status') {
        return (<div className="text-sm leading-6 text-neutral-400 dark:text-neutral-500">
        {item.message}
      </div>);
    }
    const tone = item.level === 'error'
        ? 'text-red-600 dark:text-red-400'
        : item.level === 'warning'
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-neutral-500 dark:text-neutral-400';
    return (<div className={`text-xs ${tone}`}>
      [{item.level}] {item.message}
    </div>);
}
