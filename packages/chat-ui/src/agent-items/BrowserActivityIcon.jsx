import * as React from 'react';
import { Globe, MousePointer2 } from 'lucide-react';
import { useToolHostContext } from '../tools/ToolHostContext';
export function BrowserActivityIcon({ target, className, strokeWidth = 1.8, computerUse = false, }) {
    const { renderBrowserActivityIcon } = useToolHostContext();
    const hostIcon = target && renderBrowserActivityIcon?.({ target, className });
    if (hostIcon)
        return hostIcon;
    if (computerUse) {
        return (<MousePointer2 data-browser-activity-icon="computer-use-fallback" className={className} strokeWidth={strokeWidth}/>);
    }
    return hostIcon ?? (<Globe data-browser-activity-icon="fallback" className={className} strokeWidth={strokeWidth}/>);
}
