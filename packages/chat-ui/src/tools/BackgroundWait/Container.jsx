import * as React from 'react';
import { BackgroundWaitToolPresentation } from './Presentation';
/**
 * The `backgroundWait` args block the Claude Code normalizer stamps on the
 * trailing wait row (`claude-bgwait-*`). Its presence is what routes the item
 * here instead of the shimmering subagent line.
 */
export function extractBackgroundWaitPayload(payload) {
    if (!payload || typeof payload !== 'object')
        return null;
    const args = payload.args;
    if (!args || typeof args !== 'object')
        return null;
    const backgroundWait = args.backgroundWait;
    if (!backgroundWait || typeof backgroundWait !== 'object')
        return null;
    const rawTasks = backgroundWait.tasks;
    const tasks = Array.isArray(rawTasks)
        ? rawTasks.filter((task) => Boolean(task) &&
            typeof task === 'object' &&
            typeof task.id === 'string' &&
            typeof task.description === 'string')
        : [];
    return { tasks };
}
export const BackgroundWaitTool = ({ item, payload, tasks, }) => {
    const result = payload && typeof payload === 'object'
        ? payload.result
        : undefined;
    const hasError = Boolean(result && typeof result === 'object' && 'error' in result);
    return (<BackgroundWaitToolPresentation label={item.label || 'Waiting on background work'} tasks={tasks} hasError={hasError}/>);
};
