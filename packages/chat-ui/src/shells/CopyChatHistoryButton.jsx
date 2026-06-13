import * as React from 'react';
import { Copy, Check } from 'lucide-react';
import { buildChatHistoryString } from './copyChatHistory';
export const CopyChatHistoryButton = ({ userMessageEntries, agentRunEntries, }) => {
    const [copied, setCopied] = React.useState(false);
    const resetTimerRef = React.useRef(null);
    const chatHistoryString = React.useMemo(() => {
        return buildChatHistoryString(userMessageEntries, agentRunEntries);
    }, [userMessageEntries, agentRunEntries]);
    const handleCopy = React.useCallback(async () => {
        if (!chatHistoryString) {
            return;
        }
        if (typeof navigator === 'undefined' || !navigator.clipboard) {
            return;
        }
        try {
            await navigator.clipboard.writeText(chatHistoryString);
            setCopied(true);
            if (resetTimerRef.current) {
                clearTimeout(resetTimerRef.current);
            }
            resetTimerRef.current = setTimeout(() => {
                setCopied(false);
                resetTimerRef.current = null;
            }, 2000);
        }
        catch (error) {
            // eslint-disable-next-line no-console
            console.error('[chat] Failed to copy chat history to clipboard', error);
        }
    }, [chatHistoryString]);
    React.useEffect(() => {
        return () => {
            if (resetTimerRef.current) {
                clearTimeout(resetTimerRef.current);
                resetTimerRef.current = null;
            }
        };
    }, []);
    if (!chatHistoryString) {
        return null;
    }
    return (<button type="button" onClick={handleCopy} className="p-1.5 text-neutral-500 hover:text-neutral-300 transition-colors duration-150" aria-label="Copy chat history" title="Copy chat history">
      {copied ? (<Check className="w-4 h-4"/>) : (<Copy className="w-4 h-4"/>)}
    </button>);
};
