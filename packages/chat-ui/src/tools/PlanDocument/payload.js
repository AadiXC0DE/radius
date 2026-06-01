export function extractPlanDocumentPayload(item, payload = item.payload) {
    if (item.toolName?.toLowerCase() !== 'codexplan')
        return null;
    const planPayload = payload;
    const rawMarkdown = planPayload?.result?.success?.markdown ?? planPayload?.args?.markdown;
    const markdown = typeof rawMarkdown === 'string'
        ? rawMarkdown
        : rawMarkdown == null
            ? ''
            : String(rawMarkdown);
    if (!markdown.trim())
        return null;
    const rawTitle = planPayload?.result?.success?.title;
    const title = typeof rawTitle === 'string' && rawTitle.trim()
        ? rawTitle
        : item.label || 'Plan';
    return { markdown, title };
}
