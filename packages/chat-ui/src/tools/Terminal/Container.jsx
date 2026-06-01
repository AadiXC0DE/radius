import * as React from 'react';
import { TerminalToolPresentation } from './Presentation';
import { useToolHostContext } from '../ToolHostContext';
export const TerminalTool = ({ item, payload }) => {
    const { isGlobalStreaming, shimmerStyle } = useToolHostContext();
    const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming;
    const wasCancelled = item.status === 'cancelled' || ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming);
    const args = payload?.args ?? {};
    const result = payload?.result ?? {};
    const success = result?.success;
    const error = result?.error;
    const hasError = Boolean(error);
    const streamingOutput = payload?.streamingOutput ?? '';
    const command = success?.command ??
        args.command ??
        (Array.isArray(args.simpleCommands) ? args.simpleCommands.join(' ') : '') ??
        '';
    const stdout = success?.stdout ?? error?.stdout ?? '';
    const stderr = success?.stderr ?? error?.stderr ?? '';
    const output = active ? streamingOutput : (stdout || stderr || streamingOutput || '');
    return (<TerminalToolPresentation active={active} wasCancelled={wasCancelled} hasError={hasError} command={command} output={output} shimmerStyle={shimmerStyle}/>);
};
