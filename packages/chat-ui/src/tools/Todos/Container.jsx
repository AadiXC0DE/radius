import * as React from 'react';
import { TodosToolPresentation } from './Presentation';
import { useToolHostContext } from '../ToolHostContext';
export const TodosTool = ({ item, payload }) => {
    const { isGlobalStreaming } = useToolHostContext();
    const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming;
    const args = payload?.args ?? {};
    const result = payload?.result ?? {};
    const success = result.success;
    const todos = success?.todos ?? args?.todos ?? [];
    const totalCount = success?.totalCount ?? todos.length;
    const hasExplicitMerge = args?.merge !== undefined;
    const hasCompletedTodo = todos.some((t) => t.status === 'completed' || t.status === 'TODO_STATUS_COMPLETED');
    const merge = hasExplicitMerge ? Boolean(args.merge) : hasCompletedTodo;
    return (<TodosToolPresentation active={active} globalIsStreaming={isGlobalStreaming} todos={todos} totalCount={totalCount} merge={merge}/>);
};
