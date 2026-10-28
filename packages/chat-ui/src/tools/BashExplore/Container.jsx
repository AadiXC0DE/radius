import * as React from 'react';
import { BashExploreToolPresentation } from './Presentation';
import { useToolHostContext } from '../ToolHostContext';
import { commandOutputToString } from '../../helpers/toolViewUtils';
function extractCommand(payload) {
    if (!payload || typeof payload !== 'object')
        return '';
    const p = payload;
    const args = p.args;
    const result = p.result;
    const success = result?.success;
    return (success?.command ?? args?.command ?? '');
}
function extractOutput(payload) {
    if (!payload || typeof payload !== 'object')
        return '';
    const p = payload;
    const result = p.result;
    const success = result?.success;
    const error = result?.error;
    const stdout = commandOutputToString(success?.stdout ?? error?.stdout);
    const stderr = commandOutputToString(success?.stderr ?? error?.stderr);
    const content = commandOutputToString(success?.content ?? error?.content ?? success?.text ?? error?.message);
    return stdout || stderr || content || '';
}
function getCommandDescription(command) {
    const cmd = command.trim().split(/\s+/)[0];
    switch (cmd) {
        case 'ls': return 'Listed directory';
        case 'find': return 'Found files';
        case 'tree': return 'Listed tree';
        case 'cat': return 'Read file';
        case 'head': return 'Read file start';
        case 'tail': return 'Read file end';
        case 'wc': return 'Counted';
        case 'file': return 'Checked type';
        case 'stat': return 'Got stats';
        case 'du': return 'Checked disk usage';
        case 'df': return 'Checked disk space';
        default: return 'Ran command';
    }
}
function getCommandTarget(command) {
    const parts = command.trim().split(/\s+/);
    if (parts.length <= 1)
        return '';
    for (let i = 1; i < parts.length; i++) {
        const part = parts[i];
        if (part.startsWith('-'))
            continue;
        if (part === '|')
            break;
        if (part) {
            if (part.length > 40) {
                const lastSlash = part.lastIndexOf('/');
                if (lastSlash > 10) {
                    return '...' + part.substring(lastSlash);
                }
            }
            return part;
        }
    }
    return '';
}
export const BashExploreTool = ({ item, payload }) => {
    const { isGlobalStreaming } = useToolHostContext();
    const command = extractCommand(payload);
    const output = extractOutput(payload);
    const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming;
    const description = getCommandDescription(command);
    const target = getCommandTarget(command);
    return (<BashExploreToolPresentation active={active} description={description} target={target || undefined} command={command} output={output}/>);
};
