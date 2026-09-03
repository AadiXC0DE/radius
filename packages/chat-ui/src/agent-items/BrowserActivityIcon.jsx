import * as React from 'react';
import { Globe } from 'lucide-react';
import { useToolHostContext } from '../tools/ToolHostContext';
export function BrowserActivityIcon({ target, className, strokeWidth = 1.8, }) {
    const { renderBrowserActivityIcon } = useToolHostContext();
    const hostIcon = target && renderBrowserActivityIcon?.({ target, className });
    return hostIcon ?? (<Globe data-browser-activity-icon="fallback" className={className} strokeWidth={strokeWidth}/>);
}
