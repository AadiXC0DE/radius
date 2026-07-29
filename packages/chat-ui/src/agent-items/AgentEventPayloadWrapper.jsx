import * as React from 'react';
import { AgentStreamingContext } from '../contexts/AgentStreamingContext';
const FADE_IN_DURATION_MS = 150;
export function AgentEventPayloadWrapper({ item, children, }) {
    const { isStreaming } = React.useContext(AgentStreamingContext);
    // Only fade in when the wrapper mounts during an active stream — i.e. a
    // genuinely-new item is arriving. On remounts of historical content (tab
    // switch, conversation reload) the chat is settled, so no fade.
    const isFirstRender = React.useRef(true);
    const [shouldAnimate, setShouldAnimate] = React.useState(() => isStreaming);
    React.useEffect(() => {
        if (isFirstRender.current) {
            isFirstRender.current = false;
            if (!shouldAnimate)
                return undefined;
            const timeoutId = setTimeout(() => setShouldAnimate(false), FADE_IN_DURATION_MS);
            return () => clearTimeout(timeoutId);
        }
        return undefined;
    }, [shouldAnimate]);
    if (!children)
        return null;
    return (<div className={`relative w-full ${shouldAnimate ? 'agent-item-fade-in' : ''}`} data-agent-event-kind={item.kind}>
      {children}
    </div>);
}
