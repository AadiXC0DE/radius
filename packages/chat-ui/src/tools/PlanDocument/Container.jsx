import * as React from 'react';
import { useToolHostContext } from '../ToolHostContext';
import { extractPlanDocumentPayload } from './payload';
import { PlanDocumentPresentation } from './Presentation';
export const PlanDocumentTool = ({ item, payload }) => {
    const { isGlobalStreaming } = useToolHostContext();
    const plan = extractPlanDocumentPayload(item, payload);
    const isStreaming = item.status !== 'completed' && isGlobalStreaming;
    if (!plan)
        return null;
    return (<PlanDocumentPresentation markdown={plan.markdown} title={plan.title} isStreaming={isStreaming}/>);
};
