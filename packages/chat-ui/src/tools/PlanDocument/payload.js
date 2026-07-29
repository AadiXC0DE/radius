export function extractPlanDocumentPayload(item, payload = item.payload) {
    // Kind-declared plan rows (any harness) or the legacy codexplan name;
    // either way the row is only a document when it actually carries markdown.
    if (item.tool?.kind !== 'plan' && item.toolName?.toLowerCase() !== 'codexplan')
        return null;
    const planPayload = payload;
    const rawMarkdown = planPayload?.result?.success?.markdown
        ?? planPayload?.args?.markdown
        ?? planPayload?.args?.plan;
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
